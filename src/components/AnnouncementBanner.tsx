"use client";

import { useEffect, useState } from "react";
import type { Announcement } from "@/lib/community-types";

export default function AnnouncementBanner() {
  const [items, setItems] = useState<Announcement[]>([]);

  useEffect(() => {
    fetch("/api/announcements", { cache: "no-store" })
      .then((res) => res.json() as Promise<{ announcements?: Announcement[] }>)
      .then((json) => setItems(json.announcements || []))
      .catch(() => setItems([]));
  }, []);

  if (!items.length) return null;
  return (
    <div className="announce-stack">
      {items.slice(0, 3).map((item) => (
        <div key={item.id} className="announce-banner">
          <strong>{item.title}</strong>
          <span>{item.body}</span>
        </div>
      ))}
    </div>
  );
}
