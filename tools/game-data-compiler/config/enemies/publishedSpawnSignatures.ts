/**
 * 已发布的出生配置 ID 由敌人、等级和签名组成。原生调整黑板后，
 * 已核实仍为同一出生配置的条目沿用原签名。键为关卡、敌人和等级。
 */
export const publishedSpawnSignatures: ReadonlyMap<string, string> = new Map([
  // 凶行揭明·聂菲斯Ⅶ，场景实例 56700010013 的最大生命值参数从「90」修正为「ratio」。
  ['indie_hard035_n7:eny_0079_nefarp2_hdg035:95', '346954002496'],
]);
