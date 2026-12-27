"use client";

import type { SessionUser } from "../AuthControls";
import type { StoryGroup } from "@/lib/community-types";

export default function StoryBar({
  groups,
  session,
  viewedIds,
  onAdd,
  onOpenGroup,
}: {
  groups: StoryGroup[];
  session: SessionUser | null;
  viewedIds: Set<string>;
  onAdd: () => void;
  onOpenGroup: (group: StoryGroup) => void;
}) {
  const ownGroup = session ? groups.find((group) => group.userId === session.id) ?? null : null;
  const otherGroups = groups.filter((group) => group.userId !== session?.id);

  const ringClass = (group: StoryGroup) => {
    const unviewed = group.stories.some((story) => !story.viewedByMe && !viewedIds.has(story.id));
    return unviewed ? "unviewed" : "viewed";
  };

  return (
    <div className="fx-story-bar" aria-label="Status stories">
      <div className="fx-story-item">
        <button className="fx-story-add" type="button" onClick={onAdd} aria-label="Add story">
          <span className={`fx-story-avatar ${ownGroup ? ringClass(ownGroup) : "mine"}`}>
            {session?.name?.slice(0, 1).toUpperCase() || "+"}
          </span>
          <i className="fx-story-plus" aria-hidden="true">
            +
          </i>
        </button>
        {ownGroup ? (
          <button className="fx-story-open-own" type="button" onClick={() => onOpenGroup(ownGroup)}>
            My Status
          </button>
        ) : (
          <small>My Status</small>
        )}
      </div>
      {otherGroups.map((group) => (
        <button key={group.userId} className="fx-story-item" type="button" onClick={() => onOpenGroup(group)}>
          <span className={`fx-story-avatar ${ringClass(group)}`}>{group.userName.slice(0, 1).toUpperCase()}</span>
          <small>{group.userName}</small>
        </button>
      ))}
    </div>
  );
}
