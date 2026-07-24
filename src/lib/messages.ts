import {
  AIMessage,
  BaseMessage,
  HumanMessage,
  ToolMessage,
} from "@langchain/core/messages";

// Flat jsonb dict ตาม format ที่ตกลงกัน (สไตล์ LangChain message dict)
export type StoredMessageDict = {
  type: "human" | "ai" | "tool";
  content: string;
  additional_kwargs: Record<string, unknown>;
  response_metadata: Record<string, unknown>;
  id?: string;
  name?: string;
  tool_call_id?: string;
  tool_calls?: unknown[];
  invalid_tool_calls?: unknown[];
  usage_metadata?: unknown;
};

export function serializeMessage(msg: BaseMessage): StoredMessageDict {
  const base = {
    content: typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content),
    additional_kwargs: msg.additional_kwargs ?? {},
    response_metadata: msg.response_metadata ?? {},
  };

  if (msg instanceof AIMessage) {
    return {
      ...base,
      type: "ai",
      id: msg.id,
      tool_calls: msg.tool_calls ?? [],
      invalid_tool_calls: msg.invalid_tool_calls ?? [],
      usage_metadata: msg.usage_metadata,
    };
  }
  if (msg instanceof ToolMessage) {
    return {
      ...base,
      type: "tool",
      name: msg.name,
      tool_call_id: msg.tool_call_id,
    };
  }
  return { ...base, type: "human" };
}

export function deserializeMessage(dict: StoredMessageDict): BaseMessage {
  switch (dict.type) {
    case "ai":
      return new AIMessage({
        content: dict.content,
        additional_kwargs: dict.additional_kwargs,
        response_metadata: dict.response_metadata,
        tool_calls: (dict.tool_calls ?? []) as AIMessage["tool_calls"],
        id: dict.id,
      });
    case "tool":
      return new ToolMessage({
        content: dict.content,
        tool_call_id: dict.tool_call_id ?? "",
        name: dict.name,
      });
    default:
      return new HumanMessage({ content: dict.content });
  }
}
