"use client";

import { useCallback, useEffect, useState } from "react";
import type { SessionUser } from "../AuthControls";
import StoryBar from "./StoryBar";
import StoryComposer from "./StoryComposer";
import StoryViewer from "./StoryViewer";
import type { StoryGroup } from "@/lib/community-types";
import { getStoryVisitorId, readJson, readLocalViewedStories } from "@/lib/storyClient";
import type { Signal } from "@/lib/types";

export default function HomeStories({
  session,
  signals,
  compact = true,
}: {
  session: SessionUser | null;
  signals: Signal[];
  compact?: boolean;
}) {
  const [groups, setGroups] = useState<StoryGroup[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [active, setActive] = useState<{ group: StoryGroup; index: number } | null>(null);
  const [viewedIds, setViewedIds] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    const visitorId = getStoryVisitorId();
    const res = await fetch(`/api/stories?visitorId=${encodeURIComponent(visitorId)}`, { cache: "no-store" });
    const json = await readJson<{ groups?: StoryGroup[]; error?: string }>(res);
    if (!res.ok) throw new Error(json.error || "Could not load stories");
    const next = json.groups || [];
    setGroups(next);
    return next;
  }, []);

  useEffect(() => {
    let cancelled = false;
    const visitorId = getStoryVisitorId();
    fetch(`/api/stories?visitorId=${encodeURIComponent(visitorId)}`, { cache: "no-store" })
      .then((res) => readJson<{ groups?: StoryGroup[]; error?: string }>(res).then((json) => ({ res, json })))
      .then(({ res, json }) => {
        if (cancelled) return;
        if (!res.ok) throw new Error(json.error || "Could not load stories");
        setGroups(json.groups || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load stories");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className={`fx-home-stories ${compact ? "compact" : ""}`}>
      {error ? <div className="error-banner">{error}</div> : null}
      <StoryBar
        groups={groups}
        session={session}
        viewedIds={viewedIds}
        onAdd={() => setComposerOpen(true)}
        onOpenGroup={(group) => setActive({ group, index: 0 })}
      />
      {composerOpen ? (
        <StoryComposer
          session={session}
          signals={signals}
          onClose={() => setComposerOpen(false)}
          onPosted={async () => {
            await load();
          }}
        />
      ) : null}
      {active ? (
        <StoryViewer
          key={`${active.group.userId}-${active.index}`}
          group={groups.find((group) => group.userId === active.group.userId) ?? active.group}
          startIndex={active.index}
          session={session}
          onClose={() => {
            setActive(null);
            setViewedIds(readLocalViewedStories());
            load().catch(() => undefined);
          }}
          onChanged={async () => {
            const next = await load();
            setActive((prev) => {
              if (!prev) return prev;
              const group = next.find((item) => item.userId === prev.group.userId);
              if (!group) return null;
              return { group, index: Math.min(prev.index, group.stories.length - 1) };
            });
          }}
        />
      ) : null}
    </section>
  );
}
