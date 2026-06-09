"use client";

import { Button } from "@/components/ui/button";

export default function CategoryQuizError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 px-4 py-16 text-center">
      <h2 className="text-xl font-bold text-white">Something went wrong with the category quiz.</h2>
      <Button onClick={reset} type="button">Try again</Button>
    </div>
  );
}
