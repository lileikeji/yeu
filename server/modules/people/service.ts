import { and, eq, like } from 'drizzle-orm'
import { pinyin } from 'pinyin-pro'
import { facultyProfiles } from '../../../data/faculty-directory'
import type { DatabaseClient } from '../../database/client'
import { knowledgeDocuments } from '../../database/schema'
import type { ApiAssistantCitation, ApiAssistantResponse } from '../../../shared/types/server'

export interface PeopleSearchArticle {
  title: string
  url: string
}

export interface PeopleSearchEntry {
  name: string
  affiliation: string
  position: string
  profileUrl: string | null
  articles: PeopleSearchArticle[]
  matchedBy: 'name-pattern' | 'initials' | 'exact-name'
}

interface DirectoryPerson {
  name: string
  affiliation: string
  position: string
  profileUrl: string | null
  articles: PeopleSearchArticle[]
  initials: string[]
}

type NamePatternMode = 'suffix' | 'contains' | 'prefix'

interface NamePattern {
  mode: NamePatternMode
  char: string
}

const PERSON_CONTEXT_RE = /(?:老师|教师|教授|副教授|讲师|助教|师资|教职工|是谁|个人简介|简介|哪个学院|哪位|姓名|人物|文章|署名|作者)/u
const INITIALS_TOKEN_RE = /([a-z]{2,4})(?=缩写|首字母|拼音|老师|教师|教授|副教授|讲师|助教|是谁|个人简介|简介|哪个学院|资料|信息|[\s，,。！？?、]|$)/iu
const INITIALS_STOPWORDS = new Set([
  'ai', 'gpa', 'vpn', 'app', 'pdf', 'ppt', 'ok', 'no', 'yes', 'id', 'ip',
  'qq', 'wx', 'vx', 'tel', 'edu', 'cn', 'com', 'html', 'http', 'https',
  'usb', 'wifi', 'cpu', 'gpu', 'ram', 'ssd', 'hdmi', 'mac', 'ios'
])
const NAME_STOP_CHARS = new Set([
  '的', '老', '师', '名', '字', '里', '中', '带', '尾', '最', '后', '个',
  '是', '为', '有', '以', '结', '束', '同', '学', '人', '谁', '别', '氏',
  '什', '么', '怎', '哪', '几', '多', '啥', '如', '何', '哪'
])
const NON_PERSON_TOKEN_RE = /(?:学院|学部|学系|部门|办公室|中心|书院|党委|团委|教务|宣传|人事|财务|后勤|保卫|图书|实验|教研|支部|班级|社团|协会|学生会|委员会|处$|部$|系$|室$)/u
const PERSONAL_SUFFIX_RE = /^(?:老师|教师|教授|副教授|讲师|助教|同学|校长|主任|书记|院长)$/u

function initialsFor(name: string): string[] {
  const variants = new Set<string>()
  const defaultInitials = pinyin(name, { pattern: 'first', toneType: 'none', type: 'array' }) as string[]
  variants.add(defaultInitials.join('').toLocaleLowerCase('zh-CN'))
  // 多音字姓氏（单/曾/解/仇/区/查…）默认读音未必是姓氏读音，逐字取候选读音重拼。
  const perChar = [...name].map((char) => {
    const options = pinyin(char, { toneType: 'none', type: 'array', multiple: true, mode: 'surname' }) as string[]
    return [...new Set(options.map(option => option.charAt(0).toLocaleLowerCase('zh-CN')))]
  })
  let combos = ['']
  for (const options of perChar) {
    combos = combos.flatMap(prefix => options.map(option => prefix + option))
  }
  combos.forEach(combo => variants.add(combo))
  return [...variants]
}

const facultyPeopleCache: DirectoryPerson[] = facultyProfiles.map(profile => ({
  name: profile.name,
  affiliation: [profile.college, profile.unit].filter(Boolean).join('·'),
  position: profile.position,
  profileUrl: profile.sourceUrl,
  articles: [],
  initials: initialsFor(profile.name)
}))

function extractBylineNames(text: string): string[] {
  const names = new Set<string>()
  // 署名整体在括号里：先取括号内容，再按「姓名/文」「姓名/图」拆。
  // 不能直接对整个括号做贪婪匹配——「（陈章祧/文 焦健/图）」会把「陈章祧/文」当成一个姓名。
  const blockPattern = /[（(]([^）)]{2,80})[）)]/gu
  const namePattern = /([\u4e00-\u9fa5]{2,4})\s*[/／]\s*(?:文|图|图文|供稿|编辑|审核|撰文|摄影)/gu
  let block: RegExpExecArray | null
  while ((block = blockPattern.exec(text))) {
    const content = block[1]!
    let name: RegExpExecArray | null
    while ((name = namePattern.exec(content))) {
      const candidate = name[1]!
      if (PERSONAL_SUFFIX_RE.test(candidate) || NON_PERSON_TOKEN_RE.test(candidate)) continue
      names.add(candidate)
    }
    namePattern.lastIndex = 0
  }
  return [...names]
}

const bylinePeopleCache = new Map<string, { signature: string, people: DirectoryPerson[] }>()

function bylinePeople(client: DatabaseClient): DirectoryPerson[] {
  const fingerprint = client.sqlite.prepare(`
    SELECT COUNT(*) AS total, COALESCE(MAX(updated_at), 0) AS updated
    FROM knowledge_documents
    WHERE status = 'ready'
  `).get() as { total: number, updated: number }
  const signature = `${fingerprint.total}:${fingerprint.updated}`
  const cached = bylinePeopleCache.get(client.path)
  if (cached?.signature === signature) return cached.people

  const rows = client.db.select({
    title: knowledgeDocuments.title,
    originalUrl: knowledgeDocuments.originalUrl,
    extractedText: knowledgeDocuments.extractedText
  }).from(knowledgeDocuments)
    .where(eq(knowledgeDocuments.status, 'ready'))
    .all()

  const people = new Map<string, DirectoryPerson>()
  for (const row of rows) {
    for (const name of extractBylineNames(row.extractedText)) {
      let person = people.get(name)
      if (!person) {
        person = {
          name,
          affiliation: '',
          position: '',
          profileUrl: null,
          articles: [],
          initials: initialsFor(name)
        }
        people.set(name, person)
      }
      if (row.originalUrl && !person.articles.some(article => article.url === row.originalUrl)) {
        person.articles.push({ title: row.title, url: row.originalUrl })
      }
    }
  }

  const result = [...people.values()]
  bylinePeopleCache.set(client.path, { signature, people: result })
  return result
}

function allDirectoryPeople(client: DatabaseClient): DirectoryPerson[] {
  // 同名教师（李婷/朱婷…）分开保留——只合并同名同单位的重复采集，不能把两个人并成一个。
  const merged = new Map<string, DirectoryPerson>()
  for (const person of facultyPeopleCache) merged.set(`${person.name}|${person.affiliation}`, person)
  for (const person of bylinePeople(client)) {
    const sameName = [...merged.values()].filter(existing => existing.name === person.name)
    if (sameName.length === 1) {
      for (const article of person.articles) {
        if (!sameName[0]!.articles.some(item => item.url === article.url)) sameName[0]!.articles.push(article)
      }
      continue
    }
    merged.set(`byline|${person.name}|${person.affiliation}`, person)
  }
  return [...merged.values()]
}

/** 解析「尾字带军 / 最后一个字是军 / 名字里带军 / 姓陈」这类人名结构问句。 */
export function peopleNamePatternFromQuery(query: string): NamePattern | null {
  const compact = query.normalize('NFKC').replace(/\s+/g, '')
  const suffixMatch = compact.match(/(?:尾字|最后一个字|末字)(?:是|带|为|有)?([\u4e00-\u9fa5])/u)
    ?? compact.match(/(?:名字|姓名)(?:的)?(?:结尾|末尾)(?:是|带|为|有)?([\u4e00-\u9fa5])/u)
    ?? compact.match(/以([\u4e00-\u9fa5])结尾/u)
  if (suffixMatch && !NAME_STOP_CHARS.has(suffixMatch[1]!)) {
    return { mode: 'suffix', char: suffixMatch[1]! }
  }
  const containsMatch = compact.match(/名字?(?:里|中)?(?:带|含|有)([\u4e00-\u9fa5])/u)
  if (containsMatch && !NAME_STOP_CHARS.has(containsMatch[1]!)) {
    return { mode: 'contains', char: containsMatch[1]! }
  }
  const prefixMatch = compact.match(/姓([\u4e00-\u9fa5])(?:的)?(?:老师|教师|教授|副教授|讲师|助教)?/u)
  if (prefixMatch && !NAME_STOP_CHARS.has(prefixMatch[1]!)) {
    return { mode: 'prefix', char: prefixMatch[1]! }
  }
  return null
}

function initialsFromQuery(query: string): string | null {
  const normalized = query.normalize('NFKC').toLocaleLowerCase('zh-CN')
  const match = normalized.match(INITIALS_TOKEN_RE)
  if (!match) return null
  const token = match[1]!
  if (INITIALS_STOPWORDS.has(token)) return null
  return token
}

function toEntry(person: DirectoryPerson, matchedBy: PeopleSearchEntry['matchedBy']): PeopleSearchEntry {
  return {
    name: person.name,
    affiliation: person.affiliation,
    position: person.position,
    profileUrl: person.profileUrl,
    articles: person.articles,
    matchedBy
  }
}

const NON_PERSON_OBJECT_RE = /(?:社团|协会|俱乐部|学生会|班级|宿舍|寝室|食堂|餐厅|课程|专业|学院|活动|比赛|竞赛|地点|楼|馆|店|公司|品牌|项目|文件|表格)/u

/** 是否带明确的人名语境：避免「名字里带云的社团」被当成找人。 */
function hasPersonNameContext(query: string): boolean {
  const compact = query.normalize('NFKC').replace(/\s+/g, '')
  const facultyWord = /(?:老师|教师|教授|副教授|讲师|助教|师资|教职工|姓名|人名|人物|是谁|谁|尾字|末字|最后一个字)/u.test(compact)
  if (facultyWord) return true
  if (NON_PERSON_OBJECT_RE.test(compact)) return false
  return /^姓/u.test(compact)
    || /名字|姓名/u.test(compact)
    || /名字?(?:的)?(?:结尾|末尾)/u.test(compact)
}

/** 人名检索匹配：姓名结构（尾字带军）、拼音首字母缩写（czt）、文章署名作者全名。 */
export function matchPeopleForQuery(
  client: DatabaseClient,
  query: string,
  options: { includeFacultyExactNames?: boolean } = {}
): PeopleSearchEntry[] {
  const people = allDirectoryPeople(client)
  const pattern = peopleNamePatternFromQuery(query)
  if (pattern) {
    const personContext = hasPersonNameContext(query)
    if (!personContext) return []
    return people
      .filter(person => (
        pattern.mode === 'suffix'
          ? person.name.endsWith(pattern.char)
          : pattern.mode === 'prefix'
            ? person.name.startsWith(pattern.char)
            : person.name.includes(pattern.char)
      ))
      .map(person => toEntry(person, 'name-pattern'))
  }

  const initials = initialsFromQuery(query)
  if (initials && (PERSON_CONTEXT_RE.test(query) || (query.trim().length <= 6 && initials.length >= 3))) {
    return people
      .filter(person => person.initials.includes(initials))
      .map(person => toEntry(person, 'initials'))
  }

  const facultyNames = new Set(facultyProfiles.map(profile => profile.name))
  const compact = query.normalize('NFKC').replace(/[\s，。！？、：:；;]/g, '')
  const subject = compact
    .replace(/^(?:请问|问一下|麻烦问一下|麻烦|帮我|我想|想|查找|查询|搜索|搜|找一下|找|查一下|查|看一下|看看)/u, '')
    .replace(/(?:老师|教师|教授|副教授|讲师|助教|是谁|个人简介|简介|哪个学院|资料|信息|文章)+$/u, '')
  if (!subject || subject.length < 2 || subject.length > 4) return []
  // AI 检索里教师全名交给 facultyKnowledgeLocalAnswer 输出完整履历；站内搜索没有
  // 那条链路，需要把教师也作为人物结果返回，否则搜全名仍然 0 条。
  if (facultyNames.has(subject) && !options.includeFacultyExactNames) return []
  return people
    .filter(person => person.name === subject && (options.includeFacultyExactNames || !facultyNames.has(person.name)))
    .map(person => toEntry(person, 'exact-name'))
}

function personLine(person: PeopleSearchEntry): string {
  const detail = [person.affiliation, person.position].filter(Boolean).join('，')
  if (detail) return `${person.name}（${detail}）`
  return `${person.name}（官网文章署名作者，暂未收录师资页）`
}

function mentionArticles(client: DatabaseClient, name: string): PeopleSearchArticle[] {
  const rows = client.db.select({
    title: knowledgeDocuments.title,
    originalUrl: knowledgeDocuments.originalUrl
  }).from(knowledgeDocuments)
    .where(and(
      eq(knowledgeDocuments.status, 'ready'),
      like(knowledgeDocuments.extractedText, `%${name}%`)
    ))
    .limit(10)
    .all()
  return rows
    .filter((row): row is { title: string, originalUrl: string } => Boolean(row.originalUrl))
    .filter(row => !/师资简介|师资队伍|师资力量/u.test(row.title))
    .slice(0, 2)
    .map(row => ({ title: row.title, url: row.originalUrl }))
}

function citationsForPeople(
  client: DatabaseClient,
  people: PeopleSearchEntry[],
  includeMentionArticles: boolean
): ApiAssistantCitation[] {
  const citations: ApiAssistantCitation[] = []
  const seen = new Set<string>()
  const push = (title: string, url: string, snippet: string) => {
    if (seen.has(url)) return
    seen.add(url)
    citations.push({ title, url, snippet, source: 'site' })
  }
  for (const person of people) {
    if (person.profileUrl) {
      push(
        `${person.name}｜${person.affiliation}`,
        person.profileUrl,
        `${person.name}官网公开师资页${person.position ? `，${person.position}` : ''}`
      )
    }
    for (const article of person.articles) {
      push(`《${article.title}》`, article.url, `${person.name}署名文章`)
    }
    if (includeMentionArticles) {
      for (const article of mentionArticles(client, person.name)) {
        push(`《${article.title}》`, article.url, `文中提到${person.name}`)
      }
    }
  }
  return citations.slice(0, 24)
}

function sortedByName(people: PeopleSearchEntry[]): PeopleSearchEntry[] {
  return [...people].sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))
}

function answerForPattern(
  client: DatabaseClient,
  query: string,
  pattern: NamePattern,
  people: PeopleSearchEntry[]
): ApiAssistantResponse {
  const sorted = sortedByName(people)
  const shown = sorted.slice(0, 20)
  const hasBylineOnly = shown.some(person => !person.profileUrl)
  const label = pattern.mode === 'suffix'
    ? `名字以「${pattern.char}」结尾`
    : pattern.mode === 'prefix'
      ? `姓「${pattern.char}」`
      : `名字里含「${pattern.char}」`
  const lines = shown.map((person, index) => `${index + 1}. ${personLine(person)}`)
  const extra = sorted.length > shown.length ? `\n另有 ${sorted.length - shown.length} 位未逐一列出。` : ''
  return {
    query,
    mode: 'local',
    answer: `按“${label}”在官网公开师资和官网文章署名中匹配到 ${sorted.length} 人：\n${lines.join('\n')}${extra}${hasBylineOnly ? '\n标注为官网文章署名作者的，暂未收录师资页，下方参考内容里是署名文章原文。' : ''}`,
    citations: citationsForPeople(client, shown, sorted.length <= 8),
    usedWebSearch: false,
    confidence: 0.94
  }
}

function answerForInitials(
  client: DatabaseClient,
  query: string,
  initials: string,
  people: PeopleSearchEntry[]
): ApiAssistantResponse {
  const sorted = sortedByName(people)
  const intro = sorted.length === 1
    ? `拼音缩写「${initials}」匹配到 1 人：${personLine(sorted[0]!)}。`
    : `拼音缩写「${initials}」匹配到 ${sorted.length} 人：\n${sorted.map((person, index) => `${index + 1}. ${personLine(person)}`).join('\n')}`
  return {
    query,
    mode: 'local',
    answer: `${intro}相关师资页或署名文章原文见下方参考内容。`,
    citations: citationsForPeople(client, sorted, true),
    usedWebSearch: false,
    confidence: 0.93
  }
}

/**
 * 人名检索：命中时直接给姓名、单位和原文链接；未命中返回 null，
 * 继续走原有知识库/检索链路。
 */
export function peopleDirectoryLocalAnswer(
  client: DatabaseClient,
  query: string
): ApiAssistantResponse | null {
  const matched = matchPeopleForQuery(client, query)
  if (matched.length === 0) return null

  const pattern = peopleNamePatternFromQuery(query)
  if (pattern) {
    // 「名字里带云的社团」也含「名字带X」结构，matchPeopleForQuery 已按人名语境过滤；
    // 这里只需给姓名结构问句作答。
    return answerForPattern(client, query, pattern, matched)
  }

  const initials = initialsFromQuery(query)
  if (initials && (PERSON_CONTEXT_RE.test(query) || query.trim().length <= 6)) {
    return answerForInitials(client, query, initials, matched)
  }

  const person = matched[0]!
  return {
    query,
    mode: 'local',
    answer: `${person.name}是官网文章署名作者，暂未收录师资页。目前检索到 ${person.articles.length} 篇署名文章，原文链接见下方参考内容。`,
    citations: citationsForPeople(client, matched, true),
    usedWebSearch: false,
    confidence: 0.9
  }
}
