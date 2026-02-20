import { Type } from "@sinclair/typebox";
import { NonEmptyString } from "./primitives.js";

export const TaskUiEventSchema = Type.Object(
  {
    ui_event: NonEmptyString,
  },
  { additionalProperties: true },
);

export const TaskStreamEventSchema = Type.Object(
  {
    eventId: NonEmptyString,
    sessionKey: NonEmptyString,
    ts: Type.Integer({ minimum: 0 }),
    event: TaskUiEventSchema,
  },
  { additionalProperties: false },
);

export const TasksEmitParamsSchema = Type.Object(
  {
    sessionKey: NonEmptyString,
    event: TaskUiEventSchema,
  },
  { additionalProperties: false },
);

export const TasksListParamsSchema = Type.Object(
  {
    sessionKey: NonEmptyString,
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })),
  },
  { additionalProperties: false },
);

export const TasksRespondParamsSchema = Type.Object(
  {
    sessionKey: NonEmptyString,
    taskId: NonEmptyString,
    response: NonEmptyString,
    choiceValue: Type.Optional(Type.String()),
    routeSessionKey: Type.Optional(NonEmptyString),
    metadata: Type.Optional(Type.Unknown()),
  },
  { additionalProperties: false },
);
