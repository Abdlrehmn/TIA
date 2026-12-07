/** Core chat data types used at the frontend/backend API boundary. */

export type Role = "user" | "assistant";

export interface Message {
  id: string;
  role: Role;
  content: string;
  createdAt: number;
  /** False while streamed locally; absent means a legacy completed message. */
  completed?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  /** Activity timestamp and management fields were added after localStorage v1. */
  updatedAt?: number;
  archived?: boolean;
  pinned?: boolean;
  messageCount?: number;
  messages: Message[];
}

/** Lightweight backend-owned history row; never contains message bodies. */
export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  archived: boolean;
  pinned: boolean;
  messageCount: number;
}
