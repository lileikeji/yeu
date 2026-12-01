<script setup lang="ts">
import type { CompetitionPopularityCandidate } from '~~/shared/types'
import { markPanelOriginFromPoint } from '~/utils/panel-origin'

interface Props {
  candidate: CompetitionPopularityCandidate | null
  originPoint?: { x: number, y: number } | null
  showResults: boolean
  showRankGap?: boolean
  votes: number | null
  rankText: string
  gapText: string
  voteLabel: string
  voteDisabled: boolean
  busy: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{ close: [], vote: [singerId: string, anchor?: HTMLElement | null] }>()

const { sharePage, copyText, isWechat } = useShareActions()
const { timelinePermitted } = useWechatShareCard()
const cardRef = ref<HTMLElement | null>(null)
const sharing = ref(false)
const savingCard = ref(false)
const cardPreviewUrl = ref('')
const cardFileName = ref('人气奖投票.png')
const photoFailed = ref(false)
const photoZoom = ref(false)

const open = computed(() => Boolean(props.candidate))
const photoFallback = computed(() => props.candidate?.name?.slice(0, 1) || '?')
const link = computed(() => (props.candidate ? popularitySingerShareLink(props.candidate.singerId) : ''))
const photoSrc = computed(() => (
  props.candidate ? popularitySingerPhotoPath(props.candidate.singerId, props.candidate.photoUpdatedAt) : ''
))

async function shareToFriend(): Promise<void> {
  const candidate = props.candidate
  if (!candidate) return
  sharing.value = true
  try {
    await sharePage({
      title: popularityShareTitle(candidate),
      text: popularityShareDescription(candidate),
      url: link.value,
      imageUrl: popularityShareImageUrl(candidate)
    })
  } finally {
    sharing.value = false
  }
}

function onSheetEnter(): void {
  markPanelOriginFromPoint(cardRef.value, props.originPoint)
}

function releasePreview(): void {
  if (cardPreviewUrl.value) URL.revokeObjectURL(cardPreviewUrl.value)
  cardPreviewUrl.value = ''
}

async function saveCard(): Promise<void> {
  const candidate = props.candidate
  if (!candidate) return
  savingCard.value = true
  try {
    const qr = await plainFetch<{ dataUrl: string }>('/api/public/competition/popularity/share-qr', {
      query: { url: link.value }
    })
    const blob = await renderPopularityShareCard({
      candidate,
      votes: props.showResults ? props.votes : null,
      rankText: props.rankText,
      gapText: !props.showResults && props.showRankGap ? props.gapText : undefined,
      qrDataUrl: qr.dataUrl
    })
    releasePreview()
    cardPreviewUrl.value = URL.createObjectURL(blob)
    cardFileName.value = `${candidate.number}-${candidate.name}-人气奖.png`
  } catch {
    await copyText(link.value, '选手链接')
  } finally {
    savingCard.value = false
  }
}

function downloadCard(): void {
  if (!cardPreviewUrl.value) return
  void fetch(cardPreviewUrl.value)
    .then(response => response.blob())
    .then(blob => downloadBlob(blob, cardFileName.value))
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  if (photoZoom.value) {
    photoZoom.value = false
    return
  }
  if (cardPreviewUrl.value) {
    releasePreview()
    return
  }
  emit('close')
}

watch(open, (value) => {
  if (!import.meta.client) return
  if (value) document.addEventListener('keydown', onKeydown)
  else {
    document.removeEventListener('keydown', onKeydown)
    releasePreview()
  }
})

watch(() => props.candidate?.singerId, () => {
  photoFailed.value = false
  photoZoom.value = false
})

onBeforeUnmount(() => {
  if (!import.meta.client) return
  document.removeEventListener('keydown', onKeydown)
  releasePreview()
})
</script>

<template>
  <Teleport to="body">
    <Transition
      name="sheet-backdrop"
      @enter="onSheetEnter"
    >
      <div
        v-if="candidate"
        class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
        @click.self="emit('close')"
      >
        <div
          ref="cardRef"
          class="sheet-card max-h-[88vh] w-full max-w-md overflow-y-auto rounded-3xl bg-[var(--surface)] text-[var(--ink)] shadow-2xl"
        >
          <div class="relative">
            <div class="group/photo relative h-[48vh] max-h-[520px] min-h-[260px] w-full overflow-hidden rounded-t-3xl bg-rose-50">
              <img
                v-if="candidate.photoUrl && !photoFailed"
                :src="photoSrc"
                alt=""
                aria-hidden="true"
                class="pointer-events-none absolute inset-0 size-full scale-125 object-cover opacity-45 blur-2xl"
              >
              <img
                v-if="candidate.photoUrl && !photoFailed"
                :src="photoSrc"
                :alt="candidate.name"
                class="relative size-full cursor-zoom-in object-contain transition-transform duration-500 ease-out group-hover/photo:scale-[1.03]"
                referrerpolicy="no-referrer"
                @error="photoFailed = true"
                @click="photoZoom = true"
              >
              <div
                v-else
                class="grid size-full place-items-center bg-linear-to-br from-rose-100 to-rose-200 text-6xl font-black text-rose-700"
              >
                {{ photoFallback }}
              </div>
              <span
                v-if="candidate.photoUrl && !photoFailed"
                class="pointer-events-none absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-full bg-black/50 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-xs transition-opacity duration-200 sm:opacity-80 sm:group-hover/photo:opacity-100"
              >
                <UIcon
                  name="i-lucide-zoom-in"
                  class="size-3.5"
                />
                点击放大
              </span>
              <button
                type="button"
                class="absolute right-3 top-3 grid size-9 place-items-center rounded-full bg-black/55 text-white backdrop-blur transition hover:bg-black/75 active:scale-90"
                aria-label="关闭"
                @click="emit('close')"
              >
                <UIcon name="i-lucide-x" class="size-5" />
              </button>
              <span class="absolute left-3 top-3 rounded-full bg-black/65 px-3 py-1 text-sm font-bold tabular-nums text-white">
                {{ candidate.number }}号
              </span>
            </div>

            <div class="space-y-3 p-4 sm:p-5">
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <p class="truncate text-2xl font-black leading-tight">
                    {{ candidate.name }}
                  </p>
                  <p class="mt-1 truncate text-sm text-[var(--muted-ink)]">
                    {{ candidate.className || '班级未填' }}
                  </p>
                </div>
                <div
                  v-if="showResults"
                  class="shrink-0 text-right"
                >
                  <p class="text-2xl font-black tabular-nums text-rose-700">
                    {{ votes === null ? '—' : votes }}
                    <span class="text-sm font-bold text-[var(--muted-ink)]">票</span>
                  </p>
                  <p class="mt-0.5 text-xs font-bold text-rose-700">
                    {{ rankText }}
                  </p>
                </div>
                <div
                  v-else-if="showRankGap"
                  class="shrink-0 text-right"
                >
                  <span class="inline-block rounded-full bg-rose-500/10 px-2.5 py-1 text-xs font-bold text-rose-700">
                    {{ rankText }}
                  </span>
                </div>
              </div>

              <p class="flex items-center gap-1.5 text-sm font-medium text-[var(--muted-ink)]">
                <UIcon name="i-lucide-music" class="size-4 shrink-0 text-orange-700" />
                <span class="truncate">《{{ candidate.song || '曲目待定' }}》</span>
              </p>

              <p
                v-if="showResults || showRankGap"
                class="text-xs font-medium"
                :class="!showResults && showRankGap ? 'text-rose-700 dark:text-rose-300' : 'text-[var(--muted-ink)]'"
              >
                {{ gapText }}
              </p>

              <div class="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  class="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--line)] px-3 py-2.5 text-sm font-bold transition hover:bg-[var(--surface-sunken)] active:scale-[0.97] disabled:opacity-60"
                  :disabled="sharing"
                  @click="shareToFriend"
                >
                  <UIcon name="i-lucide-share-2" class="size-4" />
                  分享给朋友
                </button>
                <button
                  type="button"
                  class="flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2.5 text-sm font-bold text-rose-700 transition hover:bg-rose-100/80 active:scale-[0.97] disabled:opacity-60 dark:border-rose-800/70 dark:bg-rose-950/35 dark:text-rose-300 dark:hover:bg-rose-950/55"
                  :disabled="savingCard"
                  @click="saveCard"
                >
                  <UIcon
                    :name="savingCard ? 'i-lucide-loader-circle' : 'i-lucide-image-down'"
                    class="size-4"
                    :class="savingCard ? 'animate-spin' : ''"
                  />
                  朋友圈海报
                </button>
              </div>

              <p
                v-if="isWechat && timelinePermitted === 'denied'"
                class="rounded-xl bg-[var(--surface-sunken)] px-3 py-2 text-[11px] leading-relaxed text-[var(--muted-ink)]"
              >
                发给好友点右上角「…」；发朋友圈请点「朋友圈海报」保存带照片与二维码长图
              </p>

              <button
                type="button"
                class="group/sheet-vote flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-3 text-sm font-bold text-white shadow-xs transition hover:bg-rose-700 hover:shadow-sm active:scale-[0.97] disabled:opacity-55"
                :disabled="voteDisabled || busy"
                @click="emit('vote', candidate.singerId, $event.currentTarget as HTMLElement | null)"
              >
                <UIcon
                  v-if="busy"
                  name="i-lucide-loader-circle"
                  class="size-4 animate-spin"
                />
                <svg
                  v-else-if="!voteDisabled"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  class="size-4 shrink-0 transition-transform duration-200 group-hover/sheet-vote:-rotate-12 group-hover/sheet-vote:scale-110"
                  aria-hidden="true"
                >
                  <path d="M5.2 6.8V14H2.8a1 1 0 0 1-1-1V7.8a1 1 0 0 1 1-1h2.4Zm1.3 0 2.1-4.3a1.1 1.1 0 0 1 2 .5v2.6h2.6a1.3 1.3 0 0 1 1.3 1.5l-.8 5.2a1.4 1.4 0 0 1-1.4 1.2H6.5V6.8Z" />
                </svg>
                {{ voteLabel }}
              </button>
            </div>
          </div>
        </div>

        <Transition name="sheet-lightbox">
          <div
            v-if="photoZoom"
            class="fixed inset-0 z-70 grid place-items-center bg-black/95 p-2"
            @click="photoZoom = false"
          >
            <img
              :src="photoSrc"
              :alt="candidate.name"
              class="sheet-lightbox-media max-h-full max-w-full object-contain"
              referrerpolicy="no-referrer"
            >
            <button
              type="button"
              class="absolute right-4 top-4 grid size-10 place-items-center rounded-full bg-white/15 text-white backdrop-blur transition hover:bg-white/25 active:scale-90"
              aria-label="close"
              @click.stop="photoZoom = false"
            >
              <UIcon name="i-lucide-x" class="size-6" />
            </button>
          </div>
        </Transition>

        <Transition name="sheet-lightbox">
          <div
            v-if="cardPreviewUrl"
            class="fixed inset-0 z-60 flex flex-col items-center justify-center gap-4 bg-slate-950/85 p-4 backdrop-blur-xs"
            @click.self="releasePreview"
          >
            <img
              :src="cardPreviewUrl"
              alt="分享卡片"
              class="sheet-lightbox-media max-h-[74vh] w-auto max-w-full rounded-2xl shadow-2xl"
            >
            <p class="text-center text-sm font-bold text-white/90">
              长按图片保存相册，即可带照片和二维码发朋友圈或微信群
            </p>
            <div class="flex items-center gap-3">
              <button
                type="button"
                class="rounded-full border border-[var(--line)] bg-[var(--surface)] px-5 py-2.5 text-sm font-bold text-[var(--ink)] transition active:scale-95"
                @click="releasePreview"
              >
                关闭
              </button>
              <button
                type="button"
                class="rounded-full bg-rose-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-rose-700 active:scale-95"
                @click="downloadCard"
              >
                下载图片
              </button>
            </div>
          </div>
        </Transition>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sheet-backdrop-enter-active {
  transition: opacity 220ms var(--ease-soft-fade);
}

.sheet-backdrop-leave-active {
  transition: opacity 180ms var(--ease-panel-out);
}

.sheet-backdrop-enter-from,
.sheet-backdrop-leave-to {
  opacity: 0;
}

.sheet-card {
  transform-origin: var(--pv-ox, 50%) var(--pv-oy, 80%);
}

.sheet-backdrop-enter-active .sheet-card {
  animation: sheet-card-in var(--dur-panel-in, 280ms) var(--ease-panel-in) both;
}

.sheet-backdrop-leave-active .sheet-card {
  animation: sheet-card-out var(--dur-panel-out, 180ms) var(--ease-panel-out) both;
}

.sheet-lightbox-enter-active {
  transition: opacity 200ms var(--ease-soft-fade);
}

.sheet-lightbox-leave-active {
  transition: opacity 150ms ease-in;
}

.sheet-lightbox-enter-from,
.sheet-lightbox-leave-to {
  opacity: 0;
}

.sheet-lightbox-enter-active .sheet-lightbox-media {
  animation: sheet-media-in 240ms var(--ease-panel-in) both;
}

.sheet-lightbox-leave-active .sheet-lightbox-media {
  animation: sheet-media-out 150ms ease-in both;
}

@keyframes sheet-card-in {
  from {
    opacity: 0;
    transform: translate3d(var(--pv-tx, 0px), var(--pv-ty, 14px), 0) scale(0.9);
  }
  to {
    opacity: 1;
    transform: translate3d(0, 0, 0) scale(1);
  }
}

@keyframes sheet-card-out {
  from {
    opacity: 1;
    transform: translate3d(0, 0, 0) scale(1);
  }
  to {
    opacity: 0;
    transform: translate3d(var(--pv-tx, 0px), var(--pv-ty, 10px), 0) scale(0.93);
  }
}

@keyframes sheet-media-in {
  from {
    opacity: 0;
    transform: scale(0.92);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

@keyframes sheet-media-out {
  from {
    opacity: 1;
    transform: scale(1);
  }
  to {
    opacity: 0;
    transform: scale(0.95);
  }
}

@media (prefers-reduced-motion: reduce) {
  .sheet-backdrop-enter-active .sheet-card,
  .sheet-backdrop-leave-active .sheet-card,
  .sheet-lightbox-enter-active .sheet-lightbox-media,
  .sheet-lightbox-leave-active .sheet-lightbox-media {
    animation: none !important;
  }
}
</style>
