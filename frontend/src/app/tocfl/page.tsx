import { Suspense } from "react";
import { Tocfl } from "@/components/tocfl/Tocfl";

export const metadata = { title: "TOCFL (beta) · bopomofo" };

export default function Page() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col">
      {/* The exercise reads its mode and focus from the URL, so it renders in the browser. */}
      <Suspense>
        <Tocfl />
      </Suspense>
    </div>
  );
}
