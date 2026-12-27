export type UserRole = "owner" | "admin" | "viewer";
export type SubscriptionTier = "free" | "premium" | "vip";
export type StoryKind = "text" | "image" | "video";
export type StoryStatus = "pending" | "approved" | "removed";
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
};

export type StoryGroup = {
  userId: string;
  userName: string;
  stories: StoryItem[];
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
export const MAX_STORY_TEXT = 500;
export const MAX_REPLY_TEXT = 280;
export const MAX_CHAT_TEXT = 500;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 8 * 1024 * 1024;
export const CHAT_RATE_LIMIT = 8;
export const CHAT_RATE_WINDOW_MS = 30_000;
