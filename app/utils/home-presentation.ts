import type { FrontendFeatureKey } from '~~/shared/config/frontend-features'

export interface HomeGuideLike {
  slug: string
  summary: string
}

export interface HomeAction {
  featureKey: FrontendFeatureKey
  title: string
  description: string
  meta: string
  icon: string
  to: string
  tone: string
}

export interface HomeTimelineStage {
  featureKey: FrontendFeatureKey
  label: string
  title: string
  items: string[]
  actionLabel: string
  to: string
}

export interface HomeMoreEntry {
  featureKey: FrontendFeatureKey
  title: string
  description: string
  to: string
  icon: string
  tone: string
  external?: boolean
}

export const homeTimelineStages: HomeTimelineStage[] = [
  {
    featureKey: 'home.timeline.before-arrival',
    label: '到校前',
    title: '先确认报到安排，不要凭群聊猜',
    items: ['确认报到时间和要带的材料', '查专业对应的住宿片区', '收藏校园地图认方向'],
    actionLabel: '查看报到准备',
    to: '/procedures/arrival'
  },
  {
    featureKey: 'home.timeline.arrival-day',
    label: '报到当天',
    title: '先看清报到方位，再按步骤办理',
    items: ['按现场指引完成报到', '到宿舍确认入住', '核对一卡通和网络'],
    actionLabel: '打开校园地图',
    to: '/map'
  },
  {
    featureKey: 'home.timeline.first-week',
    label: '入学第一周',
    title: '补齐学习和生活入口',
    items: ['确认课表和教学楼', '办理一卡通和网络', '保存安全和办事入口'],
    actionLabel: '查看全部指南',
    to: '/guides'
  }
]

export const homeMoreEntries: HomeMoreEntry[] = [
  {
    featureKey: 'home.more.checklist',
    title: '新生清单',
    description: '勾选到校前和第一周事项',
    to: '/checklist',
    icon: 'i-lucide-list-checks',
    tone: 'bg-emerald-50 text-emerald-700'
  },
  {
    featureKey: 'home.more.safety',
    title: '安全、医疗与心理支持',
    description: '保存校园 110',
    to: '/guides/safety-health',
    icon: 'i-lucide-shield-plus',
    tone: 'bg-red-50 text-red-700'
  },
  {
    featureKey: 'home.more.student-rules',
    title: '学生手册与资助',
    description: '校内规则、奖助学金和学习要求',
    to: '/student-rules',
    icon: 'i-lucide-book-open-check',
    tone: 'bg-indigo-50 text-indigo-700'
  },
  {
    featureKey: 'home.more.clubs',
    title: '学生社团',
    description: '社团方向与本学期招新',
    to: '/clubs',
    icon: 'i-lucide-users-round',
    tone: 'bg-violet-50 text-violet-700'
  },
  {
    featureKey: 'home.more.departments',
    title: '校内部门',
    description: '招生、教务、学生事务的入口',
    to: '/departments',
    icon: 'i-lucide-landmark',
    tone: 'bg-blue-50 text-blue-700'
  },
  {
    featureKey: 'home.more.nearby',
    title: '吃喝玩乐',
    description: '学生街、马甲周边与泉州市区吃喝玩乐攻略',
    to: '/nearby',
    icon: 'i-lucide-compass',
    tone: 'bg-orange-50 text-orange-700'
  },
  {
    featureKey: 'home.more.transport',
    title: '到校与离校交通',
    description: '泉州站、东站、机场到校公交',
    to: '/transport',
    icon: 'i-lucide-bus-front',
    tone: 'bg-sky-50 text-sky-800'
  },
  {
    featureKey: 'home.more.panorama',
    title: '全景云游校园',
    description: '大门、教学楼和校史馆实景',
    to: '/panorama',
    icon: 'i-lucide-orbit',
    tone: 'bg-emerald-50 text-emerald-800'
  },
  {
    featureKey: 'home.more.dorms',
    title: '宿舍实拍',
    description: '普通型、舒适型宿舍实拍',
    to: '/dorms',
    icon: 'i-lucide-bed-double',
    tone: 'bg-sky-50 text-sky-800'
  },
  {
    featureKey: 'home.more.welearn',
    title: 'WeLearn 学习工具',
    description: '第三方工具 · 下载页取最新版',
    to: 'https://dz.lileikeji.top/uploads/releases/download.php',
    icon: 'i-lucide-download',
    tone: 'bg-cyan-50 text-cyan-700',
    external: true
  }
]

export function findGuideSummary(
  guides: HomeGuideLike[],
  slug: string,
  fallback: string
): string {
  return guides.find(guide => guide.slug === slug)?.summary ?? fallback
}

export function buildHomeEssentialActions(guides: HomeGuideLike[]): HomeAction[] {
  const summary = (slug: string, fallback: string) => findGuideSummary(guides, slug, fallback)
  return [
    {
      featureKey: 'home.essential.arrival',
      title: '报到安排',
      description: summary('arrival', '查询报到时间、地点与流程'),
      meta: '入学前先看',
      icon: 'i-lucide-calendar-check-2',
      to: '/procedures/arrival',
      tone: 'bg-green-50 text-green-700'
    },
    {
      featureKey: 'home.essential.map',
      title: '校园地图',
      description: '查找宿舍、教学楼和校园服务点',
      meta: '到校后常用',
      icon: 'i-lucide-map-pinned',
      to: '/map',
      tone: 'bg-blue-50 text-blue-700'
    },
    {
      featureKey: 'home.essential.network',
      title: '校园一卡通与网络',
      description: '查看校园网、校园卡和连接问题',
      meta: '入校后办理',
      icon: 'i-lucide-wifi',
      to: '/procedures/campus-network',
      tone: 'bg-violet-50 text-violet-700'
    },
    {
      featureKey: 'home.essential.delivery',
      title: '快递与外卖',
      description: summary('express-delivery', '查看取件站点、外卖送达和取餐说明'),
      meta: '校园生活',
      icon: 'i-lucide-package-open',
      to: '/guides/express-delivery',
      tone: 'bg-orange-50 text-orange-700'
    }
  ]
}

export function buildHomeSearchTarget(query: string): { path: string, query?: { q: string } } {
  const trimmed = query.trim()
  return {
    path: '/search',
    ...(trimmed ? { query: { q: trimmed } } : {})
  }
}
