import { describe, expect, it } from 'vitest'
import { IPC_CHANNEL_NAMES, NEXA_EVENTS, NEXA_EVENT_NAMES } from './channels.js'
import { FILE_BLOCK_FORMATS, MAX_FILE_BLOCK_BYTES, MAX_FILE_NAME_LENGTH } from './file-blocks.js'
import { DEFAULT_APP_SETTINGS } from './settings.js'
import {
  IPC_SCHEMAS,
  activityListSchema,
  briefingGetSchema,
  briefingRefreshSchema,
  checkInRespondSchema,
  commitmentCreateSchema,
  commitmentUpdateSchema,
  fileSaveSchema,
  agentCreateSchema,
  agentUpdateSchema,
  conversationSetAgentSchema,
  memoryCreateSchema,
  memoryUpdateSchema,
  startupTaskSaveSchema,
} from './ipc.js'

describe('memory IPC schemas', () => {
  it('áp default an toàn cho memory create', () => {
    expect(memoryCreateSchema.parse({ content: 'Gọi tôi là Hoàng' })).toEqual({
      content: 'Gọi tôi là Hoàng',
      kind: 'preference',
      scope: 'global',
      sharingPolicy: 'internal_only',
    })
  })

  it('bắt sourceConversationId khi scope là conversation', () => {
    expect(() =>
      memoryCreateSchema.parse({
        content: 'Dùng hội thoại này làm bối cảnh',
        scope: 'conversation',
      }),
    ).toThrow(/sourceConversationId/i)
  })

  it('từ chối update không có thay đổi', () => {
    expect(() => memoryUpdateSchema.parse({ id: '91f4f2a1-46a7-4ab4-b596-c0d53bb8708d' })).toThrow(
      /At least one editable memory field/i,
    )
  })

  it('cho phép update khi có ít nhất một thay đổi hợp lệ', () => {
    expect(
      memoryUpdateSchema.parse({
        id: '91f4f2a1-46a7-4ab4-b596-c0d53bb8708d',
        expiresAt: '2026-09-01T00:00:00.000Z',
      }),
    ).toEqual({
      id: '91f4f2a1-46a7-4ab4-b596-c0d53bb8708d',
      expiresAt: '2026-09-01T00:00:00.000Z',
    })
  })
})

describe('commitment IPC schemas', () => {
  it('applies safe defaults and trims user-authored content', () => {
    expect(commitmentCreateSchema.parse({ title: '  Hoàn tất pilot  ' })).toEqual({
      title: 'Hoàn tất pilot',
      nextAction: null,
      status: 'active',
      dueAt: null,
      checkInAt: null,
      sourceConversationId: null,
      caseId: null,
    })
  })

  it('accepts a case link alone as an update and rejects a non-uuid case id', () => {
    const id = '91f4f2a1-46a7-4ab4-b596-c0d53bb8708d'
    expect(commitmentUpdateSchema.parse({ id, caseId: null })).toEqual({ id, caseId: null })
    expect(() => commitmentUpdateSchema.parse({ id, caseId: 'case-1' })).toThrow()
    expect(() => commitmentCreateSchema.parse({ title: 'A', caseId: '../x' })).toThrow()
  })

  it('rejects an empty update', () => {
    expect(() =>
      commitmentUpdateSchema.parse({ id: '91f4f2a1-46a7-4ab4-b596-c0d53bb8708d' }),
    ).toThrow(/At least one editable commitment field/i)
  })

  it('accepts reversible lifecycle and nullable scheduling changes', () => {
    expect(
      commitmentUpdateSchema.parse({
        id: '91f4f2a1-46a7-4ab4-b596-c0d53bb8708d',
        status: 'completed',
        dueAt: null,
      }),
    ).toEqual({
      id: '91f4f2a1-46a7-4ab4-b596-c0d53bb8708d',
      status: 'completed',
      dueAt: null,
    })
  })
})

describe('check-in IPC schemas', () => {
  it('keeps proactive check-ins opt-in for every new profile', () => {
    expect(DEFAULT_APP_SETTINGS.proactiveCheckInsEnabled).toBe(false)
  })

  it('keeps agent commitment writes opt-in but commitment context on by default', () => {
    // Ghi dữ liệu người dùng là quyền mới ⇒ opt-in. Đọc để trả lời sát hơn thì không.
    expect(DEFAULT_APP_SETTINGS.agentCommitmentToolsEnabled).toBe(false)
    expect(DEFAULT_APP_SETTINGS.commitmentContextEnabled).toBe(true)
  })

  it('requires snoozeMinutes only for snoozed actions', () => {
    expect(
      checkInRespondSchema.parse({
        id: '91f4f2a1-46a7-4ab4-b596-c0d53bb8708d',
        action: 'snoozed',
        snoozeMinutes: 1440,
      }),
    ).toEqual({
      id: '91f4f2a1-46a7-4ab4-b596-c0d53bb8708d',
      action: 'snoozed',
      snoozeMinutes: 1440,
    })

    expect(() =>
      checkInRespondSchema.parse({
        id: '91f4f2a1-46a7-4ab4-b596-c0d53bb8708d',
        action: 'snoozed',
      }),
    ).toThrow(/snoozeMinutes/i)

    expect(() =>
      checkInRespondSchema.parse({
        id: '91f4f2a1-46a7-4ab4-b596-c0d53bb8708d',
        action: 'acted',
        snoozeMinutes: 60,
      }),
    ).toThrow(/snoozeMinutes/i)
  })

  it('applies safe defaults for activity listing', () => {
    expect(activityListSchema.parse({})).toEqual({ limit: 200, offset: 0 })
  })
})

describe('shared IPC allowlists', () => {
  it('publishes check-in and activity channels to preload', () => {
    expect(IPC_CHANNEL_NAMES).toEqual(
      expect.arrayContaining([
        'checkin:list',
        'checkin:setEnabled',
        'checkin:respond',
        'checkin:unmute',
        'activity:list',
      ]),
    )
  })

  it('publishes check-in refresh events to renderer', () => {
    expect(NEXA_EVENTS.checkInsChanged).toBe('nexa:checkins-changed')
  })

  it('publishes the deep-link navigate event to preload', () => {
    // Preload chỉ chuyển tiếp event có trong `NEXA_EVENT_NAMES`; thiếu tên ở đây thì deep-link
    // từ thông báo/tray sẽ im lặng không tới được renderer.
    expect(NEXA_EVENTS.navigate).toBe('nexa:navigate')
    expect(NEXA_EVENT_NAMES).toContain(NEXA_EVENTS.navigate)
  })
})

describe('briefing IPC schemas', () => {
  it('bỏ mọi tham số renderer gửi kèm, kể cả JQL', () => {
    expect(
      briefingGetSchema.parse({ jql: 'assignee = admin ORDER BY created', limit: 500 }),
    ).toEqual({})
    expect(briefingRefreshSchema.parse({ jql: 'project = SECRET' })).toEqual({})
  })

  it('chấp nhận payload rỗng', () => {
    expect(briefingGetSchema.parse({})).toEqual({})
    expect(briefingRefreshSchema.parse({})).toEqual({})
  })
})

describe('briefing settings', () => {
  it('bản tin bật sẵn còn tóm tắt thì không', () => {
    expect(DEFAULT_APP_SETTINGS.dailyBriefingEnabled).toBe(true)
    expect(DEFAULT_APP_SETTINGS.dailyBriefingSummaryEnabled).toBe(false)
  })
})

describe('os notification settings', () => {
  it('cả thông báo OS lẫn nội dung trong thông báo đều mặc định tắt', () => {
    // Thông báo OS là một bề mặt rò rỉ MỚI: nội dung rời khỏi vùng mã hoá của Nexa vào trung
    // tâm thông báo của hệ điều hành. Cả hai cờ phải là quyết định tường minh của người dùng.
    expect(DEFAULT_APP_SETTINGS.checkInOsNotificationsEnabled).toBe(false)
    expect(DEFAULT_APP_SETTINGS.notificationShowContent).toBe(false)
  })

  it('thu nhỏ xuống tray là tuỳ chọn riêng và cũng mặc định tắt', () => {
    // Chỉ đổi hành vi MINIMIZE. Đóng cửa sổ vẫn thoát app — không có setting nào lật được
    // ngữ nghĩa đó, vì nó là bất biến credential chứ không phải một tuỳ chọn giao diện.
    expect(DEFAULT_APP_SETTINGS.minimizeToTrayEnabled).toBe(false)
  })
})

describe('file:save schema', () => {
  const valid = { fileName: 'so-do.drawio', format: 'drawio' as const, content: '<mxfile/>' }

  it('nhận payload hợp lệ', () => {
    expect(fileSaveSchema.parse(valid)).toEqual(valid)
  })

  it('loại mọi trường đường dẫn renderer gửi kèm', () => {
    const parsed = fileSaveSchema.parse({
      ...valid,
      path: 'C:\\Windows\\System32\\evil.drawio',
      filePath: '/etc/passwd',
      directory: 'C:\\',
    })

    expect(parsed).toEqual(valid)
    expect(Object.keys(parsed)).toEqual(['fileName', 'format', 'content'])
  })

  it('từ chối định dạng ngoài allowlist', () => {
    expect(() => fileSaveSchema.parse({ ...valid, format: 'exe' })).toThrow()
    expect(() => fileSaveSchema.parse({ ...valid, format: 'html' })).toThrow()
  })

  it('từ chối nội dung rỗng và nội dung vượt trần', () => {
    expect(() => fileSaveSchema.parse({ ...valid, content: '' })).toThrow()
    expect(() =>
      fileSaveSchema.parse({ ...valid, content: 'x'.repeat(MAX_FILE_BLOCK_BYTES + 1) }),
    ).toThrow()
  })

  it('từ chối tên file rỗng và tên file quá dài', () => {
    expect(() => fileSaveSchema.parse({ ...valid, fileName: '' })).toThrow()
    expect(() =>
      fileSaveSchema.parse({ ...valid, fileName: `${'a'.repeat(MAX_FILE_NAME_LENGTH)}.drawio` }),
    ).toThrow()
  })

  it('mọi định dạng trong allowlist đều qua được schema', () => {
    for (const format of FILE_BLOCK_FORMATS) {
      expect(fileSaveSchema.parse({ ...valid, format }).format).toBe(format)
    }
  })
})

describe('danh sách channel', () => {
  it('có file:save cạnh file:pick', () => {
    expect(IPC_CHANNEL_NAMES).toContain('file:save')
    expect(Object.keys(IPC_SCHEMAS)).toContain('file:save')
  })
})

describe('agent IPC schemas', () => {
  const id = '91f4f2a1-46a7-4ab4-b596-c0d53bb8708d'

  it('áp default an toàn khi tạo agent: trần all, không model, mọi nhóm cục bộ bật', () => {
    expect(agentCreateSchema.parse({ name: 'BA' })).toEqual({
      name: 'BA',
      icon: '🤖',
      instructions: '',
      toolCeiling: 'all',
      localGroups: { commitments: true, baWorkbench: true },
      modelId: null,
      modelProvider: null,
      delegateIds: [],
    })
  })

  it('delegateIds chỉ nhận uuid, tối đa 10, và sửa được qua update', () => {
    expect(() => agentCreateSchema.parse({ name: 'a', delegateIds: ['khong-phai-uuid'] })).toThrow()
    expect(() =>
      agentCreateSchema.parse({ name: 'a', delegateIds: Array.from({ length: 11 }, () => id) }),
    ).toThrow()
    expect(agentUpdateSchema.parse({ id, delegateIds: [] })).toEqual({ id, delegateIds: [] })
  })

  it('từ chối tên rỗng, hướng dẫn quá dài, icon ngoài danh sách, trần ngoài preset', () => {
    expect(() => agentCreateSchema.parse({ name: '   ' })).toThrow()
    expect(() => agentCreateSchema.parse({ name: 'a'.repeat(61) })).toThrow()
    expect(() => agentCreateSchema.parse({ name: 'a', instructions: 'x'.repeat(4001) })).toThrow()
    expect(() => agentCreateSchema.parse({ name: 'a', icon: 'zzz' })).toThrow()
    expect(() => agentCreateSchema.parse({ name: 'a', toolCeiling: 'jira-admin' })).toThrow()
  })

  it('không nhận profileId từ renderer', () => {
    expect(() => agentCreateSchema.parse({ name: 'a', profileId: 'other' })).toThrow()
  })

  it('model và provider phải cùng có hoặc cùng vắng', () => {
    expect(() => agentCreateSchema.parse({ name: 'a', modelId: 'm' })).toThrow(/set together/)
    expect(() => agentCreateSchema.parse({ name: 'a', modelProvider: 'litellm' })).toThrow(
      /set together/,
    )
    expect(() => agentUpdateSchema.parse({ id, modelId: 'm' })).toThrow(/set together/)
    expect(
      agentCreateSchema.parse({ name: 'a', modelId: 'm', modelProvider: 'litellm' }).modelId,
    ).toBe('m')
  })

  it('update cần ít nhất một trường sửa được', () => {
    expect(() => agentUpdateSchema.parse({ id })).toThrow(/At least one editable agent field/)
    expect(agentUpdateSchema.parse({ id, name: 'Mới' }).name).toBe('Mới')
  })

  it('gắn agent cho hội thoại cho phép bỏ agent bằng null', () => {
    expect(
      conversationSetAgentSchema.parse({ conversationId: id, agentId: null }).agentId,
    ).toBeNull()
  })
})

describe('startup task IPC schemas', () => {
  const valid = { name: '  Tin AI hôm qua ', feedUrls: [' https://a.example/feed '] }

  it('cắt khoảng trắng và áp mặc định', () => {
    expect(startupTaskSaveSchema.parse(valid)).toEqual({
      name: 'Tin AI hôm qua',
      instructions: '',
      feedUrls: ['https://a.example/feed'],
      enabled: true,
    })
  })

  it('từ chối tên rỗng, không có feed, quá 10 feed và key lạ', () => {
    expect(() => startupTaskSaveSchema.parse({ ...valid, name: '   ' })).toThrow()
    expect(() => startupTaskSaveSchema.parse({ ...valid, feedUrls: [] })).toThrow()
    expect(() =>
      startupTaskSaveSchema.parse({
        ...valid,
        feedUrls: Array.from({ length: 11 }, (_, i) => `https://a.example/${String(i)}`),
      }),
    ).toThrow()
    expect(() => startupTaskSaveSchema.parse({ ...valid, profileId: 'x' })).toThrow()
  })

  it('từ chối hướng dẫn quá 2000 ký tự', () => {
    expect(() =>
      startupTaskSaveSchema.parse({ ...valid, instructions: 'a'.repeat(2001) }),
    ).toThrow()
  })

  it('công bố channel và event cho preload', () => {
    expect(IPC_CHANNEL_NAMES).toEqual(
      expect.arrayContaining(['startupTask:list', 'startupTask:runNow', 'startupTask:followUp']),
    )
    expect(NEXA_EVENT_NAMES).toContain(NEXA_EVENTS.startupTasksChanged)
  })
})
