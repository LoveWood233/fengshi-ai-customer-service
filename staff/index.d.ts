export type Id = string | number;
export type EventName = 'sessionStart' | 'sessionSwitch' | 'sessionCreated' |
  'showNotification' | 'receiveAssistSession' | 'receiveTransferSession' |
  'CLIENT_MESSAGE' | 'STAFF_MESSAGE' | 'sessionClose' | 'sessionClear' |
  'logout' | 'invalidEvent' | 'refresh' | 'poll' | 'messages';

export interface StaffEvent {
  type: EventName;
  sessionId?: string;
  sessionIds?: string[];
  userId?: string;
  messageId?: string;
  fromTitle?: string;
  active?: boolean;
  cached?: boolean;
}

export interface ServiceRecord {
  id: string;
  sessionType: 0 | 1 | 6;
  startTime: number | null;
  closeTime: number | null;
  categoryPath: string | null;
  workSheetTitle: string | null;
  staffName: string | null;
  status: number | null;
  satisfactionName: string | null;
  platform: string | null;
}

export interface StaffContext {
  session: {
    id: string;
    userId: string | null;
    staffId: string;
    startTime: number | null;
    fromType: string | null;
    fromTitle: string | null;
    category: string | null;
    initiator: 'visitor' | 'staff' | null;
  };
  customer: {name: string | null; uid: string | null; vipLevel: number | null; tags: string[]};
  records: ServiceRecord[];
  warnings: string[];
}

export interface StaffMessage {
  id: string;
  time: number | null;
  from: number | null;
  mType: number | null;
  msg: string | null;
  status: number | null;
}

export interface Options {
  iframe: HTMLIFrameElement;
  origins: readonly string[];
  apiBase?: string;
  refreshMs?: number;
  pollIntervalMs?: number;
  timeoutMs?: number;
  onEvent?(event: StaffEvent): void;
  onContext?(data: StaffContext, event: StaffEvent & {active: boolean; cached: boolean}): void;
  onError?(error: Error & {code?: string}, event: StaffEvent): void;
}

export interface StaffClient {
  readonly activeSessionId: string | null;
  login(): Promise<void>;
  sessionCreated(sessionId: Id, userId?: Id): void;
  handlePush(type: 'CLIENT_MESSAGE' | 'STAFF_MESSAGE', data: {session_id: Id; user_id?: Id; id?: Id}): void;
  refresh(): Promise<StaffContext>;
  messages(recordId?: Id): Promise<StaffMessage[]>;
  destroy(): void;
}

export function create(options: Options): StaffClient;
export function mount(options: Options & {target: HTMLElement}): StaffClient;
