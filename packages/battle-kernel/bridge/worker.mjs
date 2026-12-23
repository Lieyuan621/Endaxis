import { IndependentBattle } from './battle.mjs';
import { postSimulationResult } from './projection.ts';
export { IndependentBattle };

// 一个 Worker 对应一个战斗。主线程只传编译后的程序和修改命令，不持有 Rust 的内存地址。
function createHandler(module, post) {
  const battle = new IndependentBattle(module);
  const cuts = new Map();
  let serial = 0,
    base;
  function requireCut(id) {
    const x = cuts.get(id);
    if (!x) throw Error('Unknown checkpoint');
    return x;
  }
  return request => {
    const { id, command, frame, checkpoint } = request;
    try {
      let saved;
      switch (command) {
        case 'load':
          battle.load(request.plan);
          cuts.clear();
          base = undefined;
          break;
        case 'reset':
          battle.reset();
          base = undefined;
          break;
        case 'save':
          saved = ++serial;
          cuts.set(saved, { token: battle.save(), count: battle.receiptCount });
          base = saved;
          break;
        case 'restore':
          battle.restore(requireCut(checkpoint).token);
          base = checkpoint;
          break;
        case 'release':
          battle.release(requireCut(checkpoint).token);
          cuts.delete(checkpoint);
          if (base === checkpoint) base = undefined;
          break;
        case 'retime':
          battle.retime(request.castId, frame);
          break;
        case 'advance':
          battle.advance(frame);
          break;
        case 'run': {
          let receiptPrefix = 0;
          if (request.from !== undefined) {
            if (request.from !== base) throw Error('Receipt prefix belongs to a different branch');
            receiptPrefix = requireCut(base).count;
          }
          battle.advance(frame);
          return postSimulationResult(id, battle.collect(), [], receiptPrefix, message =>
            post('receiptChunk' in message ? message : { ...message, ...status() }),
          );
        }
        default:
          throw Error('Unknown battle command');
      }
      post({
        id,
        ok: true,
        ...status(),
        ...(saved ? { checkpoint: saved } : {}),
      });
    } catch (error) {
      // 输入在解码前就被拒绝时旧战斗仍有效。解码失败则连同其切面一起作废。
      if (!battle.plan) {
        cuts.clear();
        base = undefined;
      }
      post({ id, ok: false, error: error.name, message: error.message, unloaded: !battle.plan });
    }
  };
  function status() {
    return {
      frame: battle.frame,
      bytes: battle.bytes,
      entries: battle.isReady ? battle.receiptCount : 0,
    };
  }
}
export function connectWorker(port) {
  let handle;
  port.onmessage = ({ data }) => {
    if (data.command === 'initialize') {
      try {
        handle = createHandler(data.module, message => port.postMessage(message));
        port.postMessage({ id: data.id, ok: true });
      } catch (err) {
        port.postMessage({ id: data.id, ok: false, error: err.name, message: err.message });
      }
    } else if (handle) handle(data);
    else port.postMessage({ id: data.id, ok: false, message: 'Missing WebAssembly module' });
  };
}
