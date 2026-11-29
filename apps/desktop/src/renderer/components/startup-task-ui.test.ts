import { describe, expect, it } from 'vitest'
import type { StartupTaskRun, StartupTaskView } from '@nexa/shared-types/renderer'
import {
  describeFeedErrors,
  describeInvalidFeeds,
  draftToStartupPayload,
  formatDataDate,
  startupCardState,
  validateStartupTaskDraft,
  visibleStartupTasks,
} from './startup-task-ui.js'

const TASK = {
  id: 't1',
  profileId: 'p',
  name: 'Tin AI',
  instructions: '',
  feedUrls: ['https://a.example/rss'],
  enabled: true,
  createdAt: '2026-11-28T00:00:00.000Z',
  updatedAt: '2026-11-28T00:00:00.000Z',
}

const RUN: StartupTaskRun = {
  taskId: 't1',
  status: 'ok',
  dataDate: '2026-11-28',
  finishedAt: '2026-11-29T01:00:00.000Z',
  summary: 'x',
  summaryStatus: 'ok',
  entries: [
    {
      title: 'A',
      link: 'https://a.example/1',
      source: 'a.example',
      publishedAt: '2026-11-28T03:00:00Z',
    },
  ],
  truncatedCount: 0,
  feedErrors: [],
}

const view = (over: Partial<StartupTaskView> = {}): StartupTaskView => ({
  task: TASK,
  run: RUN,
  running: false,
  ...over,
})

describe('draft công việc tự động', () => {
  it('một URL mỗi dòng, bỏ dòng trống và khoảng trắng', () => {
    expect(
      draftToStartupPayload({
        name: ' Tin AI ',
        instructions: ' ',
        feedText: ' https://a.example/rss \n\n https://b.example/feed\n',
        enabled: true,
      }),
    ).toEqual({
      name: 'Tin AI',
      instructions: '',
      feedUrls: ['https://a.example/rss', 'https://b.example/feed'],
      enabled: true,
    })
  })

  it('cần tên, ít nhất một feed và tối đa 10 feed', () => {
    const base = { name: 'x', instructions: '', feedText: 'https://a', enabled: true }
    expect(validateStartupTaskDraft(base)).toBeNull()
    expect(validateStartupTaskDraft({ ...base, name: ' ' })).toMatch(/tên/)
    expect(validateStartupTaskDraft({ ...base, feedText: '\n' })).toMatch(/ít nhất một/)
    expect(
      validateStartupTaskDraft({
        ...base,
        feedText: Array.from({ length: 11 }, (_, i) => `https://a/${String(i)}`).join('\n'),
      }),
    ).toMatch(/Tối đa 10/)
  })

  it('báo đúng feed nào sai', () => {
    expect(
      describeInvalidFeeds({ ok: false, invalidFeeds: [{ index: 1, reason: 'invalid_url' }] }, [
        'https://ok',
        'http://plain',
      ]),
    ).toContain('http://plain: chỉ chấp nhận địa chỉ https://')
  })
})

describe('thẻ Hôm nay', () => {
  it('phân biệt đang chạy, chưa chạy, lỗi, rỗng và có kết quả', () => {
    expect(startupCardState(view({ running: true })).kind).toBe('running')
    expect(startupCardState(view({ run: null })).kind).toBe('never')
    expect(startupCardState(view({ run: { ...RUN, status: 'failed', entries: [] } })).kind).toBe(
      'failed',
    )
    expect(startupCardState(view({ run: { ...RUN, entries: [] } })).kind).toBe('empty')
    expect(startupCardState(view()).kind).toBe('ready')
  })

  it('mô tả lỗi từng feed bằng host', () => {
    expect(
      describeFeedErrors(
        view({
          run: {
            ...RUN,
            status: 'partial',
            feedErrors: [{ host: 'b.example', code: 'http_error', httpStatus: 503 }],
          },
        }),
      ),
    ).toEqual(['Không tải được b.example: máy chủ trả lỗi (503)'])
  })

  it('định dạng ngày dữ liệu và chỉ hiện công việc đang bật', () => {
    expect(formatDataDate('2026-11-28')).toBe('28/11/2026')
    expect(visibleStartupTasks([view(), view({ task: { ...TASK, enabled: false } })])).toHaveLength(
      1,
    )
  })
})
