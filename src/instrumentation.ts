export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startSignalTracker } = await import("./lib/tracker");
    startSignalTracker();
  }
}
