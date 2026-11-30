<script setup lang="ts">
if (!import.meta.dev) {
  throw createError({ statusCode: 404, statusMessage: 'Not Found' })
}

definePageMeta({ layout: false })

const homeSearch = ref('')
const procedureSearch = ref('')
const guideSearch = ref('')
const lastSubmit = ref('—')

const rows = [
  { title: '补办学生证', meta: '教务处 · 3 个工作日' },
  { title: '图书馆座位预约', meta: '图书馆 · 当日可约' },
  { title: '校园网故障报修', meta: '信息中心 · 24 小时内响应' }
] as const
</script>

<template>
  <main class="primitives">
    <header class="primitives__head">
      <p class="primitives__eyebrow">
        dev only
      </p>
      <h1 class="primitives__title">
        共用件预览
      </h1>
      <p class="primitives__hint">
        MobileSearchBar / SectionHead / RowTile · 390×844
      </p>
    </header>

    <section class="primitives__block">
      <MobileSectionHead title="首页搜索" />
      <MobileSearchBar
        v-model="homeSearch"
        variant="home"
        placeholder="搜索办事、地点、资讯"
        @submit="lastSubmit = $event"
      />
    </section>

    <section class="primitives__block">
      <MobileSectionHead title="办事搜索" />
      <MobileSearchBar
        v-model="procedureSearch"
        variant="procedures"
        placeholder="搜索办事事项"
        @submit="lastSubmit = $event"
        @filter="lastSubmit = 'filter'"
      />
    </section>

    <section class="primitives__block">
      <MobileSectionHead
        title="生活搜索（粘性）"
        caps
      />
      <MobileSearchBar
        v-model="guideSearch"
        variant="guides"
        placeholder="搜索生活指南"
        sticky
        @submit="lastSubmit = $event"
      />
      <p class="primitives__echo">
        最近提交：{{ lastSubmit || '空' }}
      </p>
    </section>

    <section class="primitives__block">
      <MobileSectionHead
        title="行与瓦片"
        action-label="全部"
        @action="lastSubmit = 'action'"
      />
      <MobileRowTile
        v-for="row in rows"
        :key="row.title"
        :title="row.title"
        :meta="row.meta"
        to="/dev/primitives"
      />
      <MobileRowTile
        title="不可点的行"
        meta="无链接时渲染为 div"
      />
    </section>

    <section class="primitives__block">
      <MobileSectionHead title="按键与标签" />
      <div class="primitives__chips">
        <span class="primitives__chip">标签</span>
        <span class="primitives__chip primitives__chip--warm">叮叮车</span>
        <span class="primitives__chip">教务</span>
      </div>
    </section>
  </main>
</template>

<style scoped>
.primitives {
  min-height: 100dvh;
  padding: 24px 16px 40px;
  background: var(--page-bg);
  color: var(--ink);
}

.primitives__head {
  margin-bottom: 24px;
}

.primitives__eyebrow {
  margin: 0 0 4px;
  color: var(--muted-ink);
  font-size: 11px;
  letter-spacing: 1.4px;
  text-transform: uppercase;
}

.primitives__title {
  margin: 0 0 6px;
  font-size: 24px;
  font-weight: 600;
}

.primitives__hint {
  margin: 0;
  color: var(--muted-ink);
  font-size: 12px;
}

.primitives__block {
  margin-bottom: 24px;
}

.primitives__echo {
  margin: 8px 0 0;
  color: var(--muted-ink);
  font-size: 11px;
}

.primitives__chips {
  display: flex;
  gap: 8px;
}

.primitives__chip {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 10px;
  border-radius: 99px;
  background: var(--surface-sunken);
  color: var(--muted-ink);
  font-size: 10px;
}

.primitives__chip--warm {
  background: color-mix(in oklab, var(--bus-accent) 12%, var(--surface));
  color: var(--bus-accent);
}
</style>
