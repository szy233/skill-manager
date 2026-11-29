// A scripted stand-in for the platform's `sample`. Each call takes the next step of the script:
//   { text }                       answer with this text
//   { calls: [{ name, input }], text }   run these tool calls first (results in .toolResults), then answer
//   { error: { code, text? } }     reject as the platform does
//   { hang: true }                 never answer until the signal aborts, then reject { code: 'cancelled' }
export function fakeSample(script) {
  const queue = [...script];
  const fn = async (input, opts = {}) => {
    fn.seen.push({ input, opts });
    const step = queue.shift() ?? { error: { code: 'failed', message: 'the script ran out' } };
    const cancelled = { code: 'cancelled', message: 'aborted' };
    if (opts.signal && opts.signal.aborted) throw cancelled;
    if (step.hang) return new Promise((_, reject) => { if (opts.signal) opts.signal.addEventListener('abort', () => reject(cancelled)); });
    for (const call of step.calls || []) {
      const tool = (opts.tools || []).find(t => t.name === call.name);
      fn.toolResults.push(tool ? await tool.execute(call.input).catch(e => ({ error: e.message })) : { error: 'no such tool' });
    }
    if (step.error) throw step.error;
    if (opts.onText) opts.onText({ text: step.text, delta: step.text });
    return { text: step.text, truncated: false };
  };
  fn.seen = [];
  fn.toolResults = [];
  return fn;
}
