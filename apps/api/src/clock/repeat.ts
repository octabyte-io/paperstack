/**
 * Runs `task` every `every` milliseconds in the background. The timer is unref'd, so it alone never
 * keeps the process running. Returns the function that stops it.
 */
export function repeat(task: () => void, every: number): () => void {
  const timer = setInterval(task, every).unref();
  return () => {
    clearInterval(timer);
  };
}
