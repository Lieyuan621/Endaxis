export type SimulationRandomMode = 'expected' | 'sampled';

export interface SimulationRandomSettings {
  readonly mode: SimulationRandomMode;
  /** 32 位无符号整数。相同场景、种子和执行顺序得到相同结果。 */
  readonly globalSeed: number;
}
