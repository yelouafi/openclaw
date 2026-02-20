import { Type } from "@sinclair/typebox";
import type { AnyAgentTool } from "./common.js";
import { callGateway } from "../../gateway/call.js";
import { resolveRequesterForChildSession } from "../subagent-registry.js";
import { jsonResult, readStringParam } from "./common.js";

const TaskEventToolSchema = Type.Object({
  action: Type.Union([
    Type.Literal("spawn"),
    Type.Literal("update"),
    Type.Literal("remove"),
    Type.Literal("choices"),
    Type.Literal("booking_upsert"),
    Type.Literal("booking_remove"),
    Type.Literal("note"),
  ]),
  sessionKey: Type.Optional(Type.String({ minLength: 1 })),
  taskId: Type.Optional(Type.String({ minLength: 1 })),
  taskType: Type.Optional(Type.String({ minLength: 1 })),
  title: Type.Optional(Type.String({ minLength: 1 })),
  subtitle: Type.Optional(Type.String({ minLength: 1 })),
  status: Type.Optional(
    Type.Union([
      Type.Literal("active"),
      Type.Literal("waiting"),
      Type.Literal("completed"),
      Type.Literal("failed"),
      Type.Literal("cancelled"),
    ]),
  ),
  detail: Type.Optional(Type.Unknown()),
  requiresInput: Type.Optional(Type.Boolean()),
  routeSessionKey: Type.Optional(Type.String({ minLength: 1 })),
  choices: Type.Optional(
    Type.Array(
      Type.Object(
        {
          label: Type.String(),
          icon: Type.Optional(Type.String()),
          value: Type.Optional(Type.String()),
        },
        { additionalProperties: true },
      ),
    ),
  ),
  booking: Type.Optional(Type.Unknown()),
  bookingId: Type.Optional(Type.String({ minLength: 1 })),
  message: Type.Optional(Type.String({ minLength: 1 })),
  metadata: Type.Optional(Type.Unknown()),
});

function resolveTargetSessionKey(params: {
  explicitSessionKey?: string;
  agentSessionKey?: string;
}): string | undefined {
  const explicit = params.explicitSessionKey?.trim();
  if (explicit) {
    return explicit;
  }
  const agentSessionKey = params.agentSessionKey?.trim();
  if (!agentSessionKey) {
    return undefined;
  }
  if (agentSessionKey.includes(":subagent:")) {
    const requester = resolveRequesterForChildSession(agentSessionKey);
    if (requester?.requesterSessionKey?.trim()) {
      return requester.requesterSessionKey.trim();
    }
  }
  return agentSessionKey;
}

export function createTaskEventTool(opts?: { agentSessionKey?: string }): AnyAgentTool {
  return {
    label: "Task Event",
    name: "task_event",
    description:
      "Emit structured live task events for UI state (spawn/update/waiting/completed/bookings/choices).",
    parameters: TaskEventToolSchema,
    execute: async (_toolCallId, args) => {
      const params = args as Record<string, unknown>;
      const action = readStringParam(params, "action", { required: true });
      const targetSessionKey = resolveTargetSessionKey({
        explicitSessionKey: readStringParam(params, "sessionKey"),
        agentSessionKey: opts?.agentSessionKey,
      });
      if (!targetSessionKey) {
        return jsonResult({
          ok: false,
          error: "Unable to resolve target session key for task_event.",
        });
      }

      const taskId = readStringParam(params, "taskId");
      const title = readStringParam(params, "title");
      const subtitle = readStringParam(params, "subtitle");
      const status = readStringParam(params, "status");
      const taskType = readStringParam(params, "taskType") || "task";
      const routeSessionKey = readStringParam(params, "routeSessionKey") ?? opts?.agentSessionKey;

      let event: Record<string, unknown>;
      if (action === "spawn") {
        if (!taskId) {
          return jsonResult({ ok: false, error: "taskId is required for action=spawn" });
        }
        event = {
          ui_event: "task_spawned",
          task: {
            id: taskId,
            type: taskType,
            title: title ?? taskId,
            subtitle: subtitle ?? "",
            status: status ?? "active",
            detail: params.detail,
            requiresInput: params.requiresInput,
            sessionKey: opts?.agentSessionKey,
            routeSessionKey,
          },
        };
      } else if (action === "update") {
        if (!taskId) {
          return jsonResult({ ok: false, error: "taskId is required for action=update" });
        }
        event = {
          ui_event: "task_update",
          taskId,
          status,
          title,
          subtitle,
          detail: params.detail,
          requiresInput: params.requiresInput,
          routeSessionKey,
        };
      } else if (action === "remove") {
        if (!taskId) {
          return jsonResult({ ok: false, error: "taskId is required for action=remove" });
        }
        event = {
          ui_event: "task_removed",
          taskId,
        };
      } else if (action === "choices") {
        event = {
          ui_event: "choices",
          taskId,
          items: params.choices,
          message: params.message,
        };
      } else if (action === "booking_upsert") {
        event = {
          ui_event: "booking_upserted",
          booking: params.booking,
        };
      } else if (action === "booking_remove") {
        const bookingId = readStringParam(params, "bookingId");
        if (!bookingId) {
          return jsonResult({
            ok: false,
            error: "bookingId is required for action=booking_remove",
          });
        }
        event = {
          ui_event: "booking_removed",
          bookingId,
        };
      } else {
        event = {
          ui_event: "task_note",
          taskId,
          message: params.message,
          metadata: params.metadata,
        };
      }

      const result = await callGateway<{ eventId?: string; ts?: number }>({
        method: "tasks.emit",
        params: {
          sessionKey: targetSessionKey,
          event,
        },
        timeoutMs: 10_000,
      });

      return jsonResult({
        ok: true,
        sessionKey: targetSessionKey,
        event,
        eventId: result?.eventId,
        ts: result?.ts,
      });
    },
  };
}
