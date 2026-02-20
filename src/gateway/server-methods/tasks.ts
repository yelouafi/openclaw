import crypto from "node:crypto";
import type { GatewayRequestHandlers } from "./types.js";
import { AGENT_LANE_NESTED, AGENT_LANE_SUBAGENT } from "../../agents/lanes.js";
import { callGateway } from "../../gateway/call.js";
import { INTERNAL_MESSAGE_CHANNEL } from "../../utils/message-channel.js";
import {
  ErrorCodes,
  errorShape,
  formatValidationErrors,
  validateTasksEmitParams,
  validateTasksListParams,
  validateTasksRespondParams,
} from "../protocol/index.js";
import { appendTaskEvent, getTaskById, getTaskStateSnapshot } from "../server-task-events.js";

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  return value as JsonRecord;
}

function emitTaskEvent(params: {
  sessionKey: string;
  event: JsonRecord;
  context: {
    broadcast: (event: string, payload: unknown, opts?: { dropIfSlow?: boolean }) => void;
    nodeSendToSession: (sessionKey: string, event: string, payload: unknown) => void;
  };
}) {
  const stored = appendTaskEvent({ sessionKey: params.sessionKey, event: params.event });
  const payload = {
    sessionKey: stored.sessionKey,
    eventId: stored.eventId,
    ts: stored.ts,
    event: stored.event,
  };
  params.context.broadcast("task", payload, { dropIfSlow: true });
  params.context.nodeSendToSession(params.sessionKey, "task", payload);
  return payload;
}

function resolveRouteSessionKey(params: {
  sessionKey: string;
  routeSessionKey?: string;
  taskId: string;
}): string | undefined {
  if (params.routeSessionKey?.trim()) {
    return params.routeSessionKey.trim();
  }
  const task = getTaskById(params.sessionKey, params.taskId);
  const taskRecord = asRecord(task);
  const explicitRoute =
    typeof taskRecord?.routeSessionKey === "string" ? taskRecord.routeSessionKey : "";
  if (explicitRoute) {
    return explicitRoute;
  }
  const taskSession = typeof taskRecord?.sessionKey === "string" ? taskRecord.sessionKey : "";
  if (taskSession) {
    return taskSession;
  }
  return undefined;
}

export const tasksHandlers: GatewayRequestHandlers = {
  "tasks.emit": ({ params, respond, context }) => {
    if (!validateTasksEmitParams(params)) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          `invalid tasks.emit params: ${formatValidationErrors(validateTasksEmitParams.errors)}`,
        ),
      );
      return;
    }
    const p = params as { sessionKey: string; event: JsonRecord };
    const payload = emitTaskEvent({
      sessionKey: p.sessionKey,
      event: p.event,
      context,
    });
    respond(true, { ok: true, ...payload });
  },

  "tasks.list": ({ params, respond }) => {
    if (!validateTasksListParams(params)) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          `invalid tasks.list params: ${formatValidationErrors(validateTasksListParams.errors)}`,
        ),
      );
      return;
    }
    const p = params as { sessionKey: string; limit?: number };
    const snapshot = getTaskStateSnapshot({ sessionKey: p.sessionKey, limit: p.limit });
    respond(true, {
      ok: true,
      sessionKey: p.sessionKey,
      tasks: snapshot.tasks,
      bookings: snapshot.bookings,
      events: snapshot.events,
    });
  },

  "tasks.respond": async ({ params, respond, context }) => {
    if (!validateTasksRespondParams(params)) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          `invalid tasks.respond params: ${formatValidationErrors(validateTasksRespondParams.errors)}`,
        ),
      );
      return;
    }

    const p = params as {
      sessionKey: string;
      taskId: string;
      response: string;
      choiceValue?: string;
      routeSessionKey?: string;
      metadata?: unknown;
    };

    const responsePayload = emitTaskEvent({
      sessionKey: p.sessionKey,
      event: {
        ui_event: "task_response",
        taskId: p.taskId,
        response: p.response,
        choiceValue: p.choiceValue,
        metadata: p.metadata,
      },
      context,
    });

    emitTaskEvent({
      sessionKey: p.sessionKey,
      event: {
        ui_event: "task_update",
        taskId: p.taskId,
        status: "active",
      },
      context,
    });

    const routeSessionKey = resolveRouteSessionKey({
      sessionKey: p.sessionKey,
      routeSessionKey: p.routeSessionKey,
      taskId: p.taskId,
    });

    if (!routeSessionKey) {
      respond(true, {
        ok: true,
        ...responsePayload,
        forwarded: false,
      });
      return;
    }

    try {
      const isSubagentSession = routeSessionKey.includes(":subagent:");
      const lane = isSubagentSession ? AGENT_LANE_SUBAGENT : AGENT_LANE_NESTED;
      const forward = await callGateway<{ runId?: string }>({
        method: "agent",
        params: {
          sessionKey: routeSessionKey,
          message: [
            `[Task Response] Task ${p.taskId}`,
            `Response: ${p.response}`,
            p.choiceValue ? `Choice: ${p.choiceValue}` : undefined,
          ]
            .filter(Boolean)
            .join("\n"),
          idempotencyKey: crypto.randomUUID(),
          deliver: false,
          channel: INTERNAL_MESSAGE_CHANNEL,
          lane,
        },
        timeoutMs: 10_000,
      });
      respond(true, {
        ok: true,
        ...responsePayload,
        forwarded: true,
        routeSessionKey,
        runId: forward?.runId,
      });
    } catch (err) {
      respond(true, {
        ok: true,
        ...responsePayload,
        forwarded: false,
        routeSessionKey,
        forwardError: err instanceof Error ? err.message : String(err),
      });
    }
  },
};
