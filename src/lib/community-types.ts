export type UserRole = "owner" | "admin" | "viewer";
export type SubscriptionTier = "free" | "premium" | "vip";
export type StoryKind = "text" | "image" | "video" | "signal";
export type StoryStatus = "pending" | "approved" | "removed";
export type StoryGradient = "emerald" | "gold" | "cyan" | "crimson" | "midnight";
export type ChatRoomKind = "public" | "coin" | "signal";

export type CommunityUser = {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  subscriptionTier: SubscriptionTier;
  subscriptionExpiresAt: string | null;
  banned: boolean;
  mutedUntil: string | null;
};

export type SignalSnapshot = {
  symbol: string;
  direction: "LONG" | "SHORT";
  timeframe: string;
  entry: number;
  tp1: number;
  tp2: number;
  tp3: number;
  sl: number;
  leverage: number;
  timestamp: string;
  priceScale: number;
};

export type StoryItem = {
  id: string;
  userId: string;
  userName: string;
  kind: StoryKind;
  body: string | null;
  mediaUrl: string | null;
  status: StoryStatus;
  createdAt: string;
  expiresAt: string;
  likeCount: number;
  likedByMe: boolean;
  replyCount: number;
  caption: string | null;
  bgGradient: StoryGradient | null;
  mediaType: string | null;
  signalSnapshot: SignalSnapshot | null;
  viewerCount: number;
  viewedByMe: boolean;
};

export type StoryGroup = {
  userId: string;
  userName: string;
  stories: StoryItem[];
  hasUnviewed: boolean;
};

export type StoryReply = {
  id: string;
  storyId: string;
  userId: string;
  userName: string;
  body: string;
  createdAt: string;
};

export type ChatRoom = {
  id: string;
  title: string;
  kind: ChatRoomKind;
  minTier: SubscriptionTier;
};

export type ChatMessage = {
  id: string;
  roomId: string;
  userId: string;
  userName: string;
  body: string;
  createdAt: string;
};

export type ChatReport = {
  id: string;
  reporterId: string;
  reporterName: string;
  messageId: string | null;
  reportedUserId: string | null;
  reportedUserName: string | null;
  reason: string;
  status: string;
  createdAt: string;
};

export type Announcement = {
  id: string;
  title: string;
  body: string;
  active: boolean;
  createdAt: string;
};

export const TIER_RANK: Record<SubscriptionTier, number> = {
  free: 0,
  premium: 1,
  vip: 2,
};

export const STORY_TTL_MS = 24 * 60 * 60 * 1000;
export const STORY_SLIDE_MS = 5500;
export const MAX_STORY_TEXT = 500;
export const MAX_STORY_CAPTION = 280;
export const MAX_REPLY_TEXT = 280;
export const MAX_CHAT_TEXT = 500;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 8 * 1024 * 1024;
export const MAX_STORY_IMAGE_DATA_CHARS = 900_000;
export const STORY_GRADIENTS = ["emerald", "gold", "cyan", "crimson", "midnight"] as const;
export const CHAT_RATE_LIMIT = 8;
export const CHAT_RATE_WINDOW_MS = 30_000;
