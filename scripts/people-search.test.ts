import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { closeDatabase, getDatabase, type DatabaseClient } from '../server/database/client'
import { runMigrations } from '../server/database/migrate'
import { answerCampusQuestion } from '../server/modules/assistant/service'
import { matchPeopleForQuery, peopleNamePatternFromQuery } from '../server/modules/people/service'
import { searchPublishedContent } from '../server/modules/search/service'

const assistantConfig = {
  gatewayBaseUrl: '',
  gatewayApiKey: '',
  gatewayModel: '',
  gatewayTimeoutMs: 1000,
  mcpSearchUrl: '',
  mcpSearchBearerToken: '',
  mcpAllowedHosts: '',
  mcpToolName: '',
  mcpTimeoutMs: 1000
}

const bylineArticleUrl = 'https://www.yeu.edu.cn/2025/0104/c770a47232/page.htm'

function insertBylineDocument(client: DatabaseClient): void {
  const now = Date.now()
  client.sqlite.prepare(`
    INSERT INTO knowledge_documents (
      id, kind, title, original_url, content_hash, extracted_text, status,
      captured_at, processed_at, created_at, updated_at
    ) VALUES (
      'doc-people-search', 'webpage', '我校召开专题会议 部署期末及寒假校园安全工作',
      ?, 'hash-people-search',
      '会议对期末及寒假校园安全工作作出部署，确保假期各项工作正常运转。（陈章祧/图文）
       分享到：微信扫一扫：分享',
      'ready', ?, ?, ?, ?
    )
  `).run(bylineArticleUrl, now, now, now, now)
}

test('name pattern parser understands suffix, contains and surname questions', () => {
  assert.deepEqual(peopleNamePatternFromQuery('老师名字里尾字带军的老师'), { mode: 'suffix', char: '军' })
  assert.deepEqual(peopleNamePatternFromQuery('名字最后一个字是军的老师'), { mode: 'suffix', char: '军' })
  assert.deepEqual(peopleNamePatternFromQuery('名字以军结尾的老师'), { mode: 'suffix', char: '军' })
  assert.deepEqual(peopleNamePatternFromQuery('名字里含军的老师'), { mode: 'contains', char: '军' })
  assert.deepEqual(peopleNamePatternFromQuery('姓陈的老师'), { mode: 'prefix', char: '陈' })
  assert.equal(peopleNamePatternFromQuery('成绩什么时候出'), null)
  assert.equal(peopleNamePatternFromQuery('最后一个字是什么'), null)
})

test('people lookup matches faculty suffix questions and byline article authors', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'yeu-people-search-'))
  const databasePath = join(directory, 'test.sqlite')
  const client = getDatabase(databasePath)
  try {
    runMigrations(client)
    insertBylineDocument(client)

    const suffix = matchPeopleForQuery(client, '老师名字里尾字带军的老师')
    const names = suffix.map(person => person.name)
    assert.ok(names.includes('王建军'))
    assert.ok(names.includes('姬长军'))
    assert.ok(!names.includes('薛军楼'), '尾字问句不应包含名字中间的军')

    const contains = matchPeopleForQuery(client, '名字里含军的老师')
    assert.ok(contains.some(person => person.name === '薛军楼'))

    const byInitials = matchPeopleForQuery(client, 'czt老师', { includeFacultyExactNames: true })
    assert.deepEqual(byInitials.map(person => person.name), ['陈章祧'])
    assert.equal(byInitials[0]?.profileUrl, null)
    assert.equal(byInitials[0]?.articles[0]?.url, bylineArticleUrl)

    const facultyInitials = matchPeopleForQuery(client, 'wjj老师', { includeFacultyExactNames: true })
    assert.deepEqual(facultyInitials.map(person => person.name), ['王建军'])

    const assistant = await answerCampusQuestion(client, '老师名字里尾字带军', assistantConfig)
    assert.equal(assistant.mode, 'local')
    assert.match(assistant.answer, /王建军/u)
    assert.match(assistant.answer, /姬长军/u)
    assert.ok(assistant.citations.some(citation => citation.url.includes('jjxy.yeu.edu.cn')))
  } finally {
    closeDatabase(databasePath)
    rmSync(directory, { recursive: true, force: true })
  }
})

test('site search returns people with their source article link', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'yeu-people-site-search-'))
  const databasePath = join(directory, 'test.sqlite')
  const client = getDatabase(databasePath)
  try {
    runMigrations(client)
    insertBylineDocument(client)

    const byInitials = searchPublishedContent(client, 'czt', 20)
    const person = byInitials.items.find(item => item.resultType === 'people')
    assert.ok(person)
    assert.equal(person.title, '陈章祧')
    assert.equal(person.to, bylineArticleUrl)
    assert.equal(person.entityType, 'person')

    const bySuffix = searchPublishedContent(client, '名字里尾字带军', 20)
    assert.ok(bySuffix.items.some(item => item.resultType === 'people' && item.title === '王建军'))
    assert.ok(bySuffix.items.some(item => item.resultType === 'people' && item.title === '姬长军'))

    const byExactName = searchPublishedContent(client, '王建军', 20)
    assert.ok(byExactName.items.some(item => item.resultType === 'people' && item.title === '王建军'))

    const typed = searchPublishedContent(client, 'czt', 20, 'people')
    assert.ok(typed.items.every(item => item.resultType === 'people'))
  } finally {
    closeDatabase(databasePath)
    rmSync(directory, { recursive: true, force: true })
  }
})
