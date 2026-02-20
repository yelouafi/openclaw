import crypto from "node:crypto";

type JsonRecord = Record<string, unknown>;

type TaskState = {
  tasks: Map<string, JsonRecord>;
  bookings: Map<string, JsonRecord>;
  events: TaskStreamEvent[];
};

export type TaskStreamEvent = {
  eventId: string;
  sessionKey: string;
  ts: number;
  event: JsonRecord;
};

const MAX_EVENTS_PER_SESSION = 500;
const taskSessions = new Map<string, TaskState>();

function asRecord(value: unknown): JsonRecord | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  return value as JsonRecord;
}

function ensureState(sessionKey: string): TaskState {
  const existing = taskSessions.get(sessionKey);
  if (existing) {
    return existing;
  }
  const next: TaskState = {
    tasks: new Map<string, JsonRecord>(),
    bookings: new Map<string, JsonRecord>(),
    events: [],
  };
  taskSessions.set(sessionKey, next);
  return next;
}

function applyTaskEvent(state: TaskState, event: JsonRecord) {
  const kind = typeof event.ui_event === "string" ? event.ui_event : "";

  if (kind === "task_spawned") {
    const task = asRecord(event.task);
    const taskId = typeof task?.id === "string" ? task.id : "";
    if (!task || !taskId) {
      return;
    }
    state.tasks.set(taskId, { ...task });
    return;
  }

  if (kind === "task_update") {
    const taskIdRaw =
      typeof event.taskId === "string"
        ? event.taskId
        : typeof asRecord(event.task)?.id === "string"
          ? String(asRecord(event.task)?.id)
          : "";
    if (!taskIdRaw) {
      return;
    }
    const prev = state.tasks.get(taskIdRaw) ?? { id: taskIdRaw };
    const patch: JsonRecord = {};
    const fieldNames = [
      "type",
      "title",
      "subtitle",
      "status",
      "detail",
      "requiresInput",
      "routeSessionKey",
      "sessionKey",
      "timeAgo",
    ];
    for (const field of fieldNames) {
      if (field in event) {
        patch[field] = event[field];
      }
    }
    const taskPatch = asRecord(event.task);
    state.tasks.set(taskIdRaw, {
      ...prev,
      ...taskPatch,
      ...patch,
      id: taskIdRaw,
    });
    return;
  }

  if (kind === "task_removed") {
    const taskId = typeof event.taskId === "string" ? event.taskId : "";
    if (!taskId) {
      return;
    }
    state.tasks.delete(taskId);
    return;
  }

  if (kind === "booking_upserted" || kind === "booking_created" || kind === "booking_updated") {
    const booking = asRecord(event.booking);
    const bookingId = typeof booking?.id === "string" ? booking.id : "";
    if (!booking || !bookingId) {
      return;
    }
    state.bookings.set(bookingId, { ...booking });
    return;
  }

  if (kind === "booking_removed") {
    const bookingId = typeof event.bookingId === "string" ? event.bookingId : "";
    if (!bookingId) {
      return;
    }
    state.bookings.delete(bookingId);
    return;
  }
}

export function appendTaskEvent(params: {
  sessionKey: string;
  event: JsonRecord;
}): TaskStreamEvent {
  const state = ensureState(params.sessionKey);
  const ts = Date.now();
  const stored: TaskStreamEvent = {
    eventId: crypto.randomUUID(),
    sessionKey: params.sessionKey,
    ts,
    event: { ...params.event },
  };
  state.events.push(stored);
  if (state.events.length > MAX_EVENTS_PER_SESSION) {
    state.events.splice(0, state.events.length - MAX_EVENTS_PER_SESSION);
  }
  applyTaskEvent(state, stored.event);
  return stored;
}

export function getTaskStateSnapshot(params: { sessionKey: string; limit?: number }) {
  const state = ensureState(params.sessionKey);
  const limit =
    typeof params.limit === "number" && Number.isFinite(params.limit)
      ? Math.max(1, Math.min(500, Math.floor(params.limit)))
      : 100;
  const events = state.events.slice(Math.max(0, state.events.length - limit));
  return {
    tasks: Array.from(state.tasks.values()),
    bookings: Array.from(state.bookings.values()),
    events,
  };
}

export function getTaskById(sessionKey: string, taskId: string): JsonRecord | undefined {
  const state = taskSessions.get(sessionKey);
  if (!state) {
    return undefined;
  }
  return state.tasks.get(taskId);
}

export function resetTaskEventsForTests() {
  taskSessions.clear();
}
