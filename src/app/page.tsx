import { Suspense } from "react";
import Terminal from "@/components/Terminal";

export const maxDuration = 15;

export default function Home() {
  return (
    <Suspense fallback={<Terminal initialPending />}>
      <Terminal initialPending />
    </Suspense>
  );
}
