type Reader<T> = (signal: AbortSignal) => Promise<T>;

export async function readStockEventSources<T, F, H>(sources: {
  timeline: Reader<T>;
  form4: Reader<F>;
  form13f: Reader<H>;
}, timeoutMs = 12_000) {
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  function limited<V>(name: string, read: Reader<V>): Promise<V> {
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error(name + ' 读取超时')), { once: true });
      read(signal).then(resolve, reject);
    });
  }

  try {
    const [timeline, form4, form13f] = await Promise.allSettled([
      limited('新闻与日历', sources.timeline),
      limited('SEC Form 4', sources.form4),
      limited('SEC 13F', sources.form13f),
    ]);
    return { timeline, form4, form13f };
  } finally {
    clearTimeout(timer);
  }
}
