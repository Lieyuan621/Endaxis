import { elementalAttachments } from './prepare.ts';

export const literal = value => ({ kind: 'Number', value });
// 编译图已拒绝循环引用。数值、条件和字符串均可经多级别名转接。
export function expr(operand) {
  while (operand?.node) operand = operand.node.expression;
  return operand;
}
export const pascal = s => s[0].toUpperCase() + s.slice(1);
export const elements = elementalAttachments.buffs.filter(
  d =>
    d.role?.kind === 'elementalAttachment' ||
    d.role?.kind === 'elementalBurst' ||
    d.role?.kind === 'compoundStatus',
);
/** @param {'elementalAttachment' | 'elementalBurst'} role */
export const elemental = (element, role) =>
  elements.find(d => d.role?.kind === role && d.role.element === element);
