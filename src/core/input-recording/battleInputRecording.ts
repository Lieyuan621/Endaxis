export type BattleInputDeviceKind = 'keyboard' | 'mouse' | 'gamepad';

export interface BattleInputControl {
  readonly device: string;
  readonly code: string;
}

export interface BattleInputChange extends BattleInputControl {
  readonly value: number;
}

export interface BattleInputBindingControl extends BattleInputControl {
  /** Normalized trigger values for interpreting the analog axis as a button. */
  readonly pressPoint?: number;
  readonly releasePoint?: number;
}

export interface BattleInputBinding {
  readonly action: string;
  /** Chords list modifiers first and their main button last. */
  readonly controls: readonly BattleInputBindingControl[];
  /** Any active control in this list inhibits the binding. */
  readonly unless?: readonly BattleInputBindingControl[];
}

export interface BattleInputSample {
  readonly timeUs: number;
  readonly changes: readonly BattleInputChange[];
  readonly focus?: 'lost' | 'gained';
  readonly connected?: readonly string[];
  readonly disconnected?: readonly string[];
}

export interface BattleInputRecording {
  readonly kind: 'battleInputRecording';
  readonly version: 1;
  readonly durationUs: number;
  readonly devices: readonly { readonly id: string; readonly kind: BattleInputDeviceKind }[];
  readonly bindings: readonly BattleInputBinding[];
  readonly initial: readonly BattleInputChange[];
  readonly samples: readonly BattleInputSample[];
}

type AttackTransition =
  | { readonly pressed: true; readonly sampleIndex: number }
  | { readonly pressed: false; readonly reset?: true };

export type BattleAttackInputFrame = AttackTransition & { readonly frame: number };

function fail(path: string, problem: string): never {
  throw new Error(`Invalid battle input recording at ${path}: ${problem}`);
}

function fields(input: unknown, path: string, allowed: string[]): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    fail(path, 'expected an object');
  }
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) fail(`${path}.${key}`, 'unexpected field');
  }
  return input as Record<string, unknown>;
}

function array<T>(input: unknown, path: string, read: (item: unknown, path: string) => T): T[] {
  if (!Array.isArray(input)) fail(path, 'expected an array');
  return input.map((item, index) => read(item, `${path}[${index}]`));
}

function identifier(input: unknown, path: string): string {
  if (typeof input !== 'string' || !input.trim() || input.trim() !== input) {
    fail(path, 'expected a non-empty identifier without surrounding whitespace');
  }
  return input;
}

function microseconds(input: unknown, path: string): number {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 0) {
    fail(path, 'expected non-negative integer microseconds');
  }
  return input;
}

function unique(keys: readonly string[], path: string): void {
  if (new Set(keys).size !== keys.length) fail(path, 'duplicate entry');
}

function keyOf(control: BattleInputControl): string {
  return JSON.stringify([control.device, control.code]);
}

const stickAxes = new Set(['LeftX', 'LeftY', 'RightX', 'RightY']);
const triggers = new Set(['LeftTrigger', 'RightTrigger']);
export function battleInputValueKind(device: BattleInputDeviceKind, code: string) {
  if (device === 'gamepad' && stickAxes.has(code)) return 'stick';
  if (device === 'gamepad' && triggers.has(code)) return 'trigger';
  if (device === 'mouse' && ['WheelX', 'WheelY', 'DeltaX', 'DeltaY'].includes(code)) return 'delta';
  return 'button';
}

export function parseBattleInputRecording(value: unknown): BattleInputRecording {
  const doc = fields(typeof value === 'string' ? JSON.parse(value) : value, '$', [
    'kind',
    'version',
    'durationUs',
    'devices',
    'bindings',
    'initial',
    'samples',
  ]);
  if (doc.kind !== 'battleInputRecording' || doc.version !== 1) {
    fail('$', 'unsupported format or version');
  }
  const durationUs = microseconds(doc.durationUs, 'durationUs');
  const devices = array(doc.devices, 'devices', (item, path) => {
    const d = fields(item, path, ['id', 'kind']);
    const id = identifier(d.id, path + '.id');
    if (d.kind !== 'keyboard' && d.kind !== 'mouse' && d.kind !== 'gamepad') {
      fail(path + '.kind', 'unknown device kind');
    }
    return { id, kind: d.kind as BattleInputDeviceKind };
  });
  unique(
    devices.map(d => d.id),
    'devices',
  );
  const kinds = new Map(devices.map(d => [d.id, d.kind]));
  function deviceId(input: unknown, path: string): string {
    const id = identifier(input, path);
    if (!kinds.has(id)) fail(path, 'unknown device');
    return id;
  }
  function control(v: Record<string, unknown>, path: string): BattleInputControl {
    return {
      device: deviceId(v.device, path + '.device'),
      code: identifier(v.code, path + '.code'),
    };
  }
  function controls(input: unknown, path: string): BattleInputBindingControl[] {
    const entries = array(input, path, (item, p) => {
      const v = fields(item, p, ['device', 'code', 'pressPoint', 'releasePoint']);
      const c = control(v, p);
      const { pressPoint, releasePoint } = v;
      if (pressPoint === undefined && releasePoint === undefined) return c;
      if (battleInputValueKind(kinds.get(c.device)!, c.code) !== 'trigger')
        fail(p, 'press thresholds require a trigger');
      if (
        typeof pressPoint !== 'number' ||
        !Number.isFinite(pressPoint) ||
        pressPoint <= 0 ||
        pressPoint > 1
      )
        fail(p + '.pressPoint', 'expected a normalized threshold above zero');
      if (
        typeof releasePoint !== 'number' ||
        !Number.isFinite(releasePoint) ||
        releasePoint < 0 ||
        releasePoint > pressPoint
      )
        fail(p + '.releasePoint', 'expected a normalized threshold at or below pressPoint');
      return { ...c, pressPoint, releasePoint };
    });
    unique(entries.map(keyOf), path);
    return entries;
  }
  function changes(input: unknown, path: string, baseline = false): BattleInputChange[] {
    const entries = array(input, path, (item, p) => {
      const v = fields(item, p, ['device', 'code', 'value']);
      const c = control(v, p);
      const n = v.value;
      if (typeof n !== 'number' || !Number.isFinite(n))
        fail(p + '.value', 'expected a finite number');
      switch (battleInputValueKind(kinds.get(c.device)!, c.code)) {
        case 'button':
          if (n !== 0 && n !== 1) fail(p + '.value', 'expected a button state of 0 or 1');
          break;
        case 'stick':
          if (n < -1 || n > 1) fail(p + '.value', 'expected a signed normalized axis');
          break;
        case 'trigger':
          if (n < 0 || n > 1) fail(p + '.value', 'expected a normalized trigger');
          break;
        case 'delta':
          if (!Number.isSafeInteger(n) || n === 0)
            fail(p + '.value', 'expected a nonzero integral delta');
          if (baseline) fail(p, 'relative movements have no initial state');
      }
      return { ...c, value: n };
    });
    unique(entries.map(keyOf), path);
    return entries;
  }
  const bindings = array(doc.bindings, 'bindings', (item, path): BattleInputBinding => {
    const b = fields(item, path, ['action', 'controls', 'unless']);
    const action = identifier(b.action, path + '.action');
    const required = controls(b.controls, path + '.controls');
    if (!required.length) fail(path, 'binding has no controls');
    const unless = b.unless === undefined ? undefined : controls(b.unless, path + '.unless');
    unique([...required, ...(unless ?? [])].map(keyOf), path);
    return { action, controls: required, ...(unless && { unless }) };
  });
  const initial = changes(doc.initial, 'initial', true);
  let lastTimeUs = 0;
  let focused = true;
  const offline = new Set<string>();
  const samples = array(doc.samples, 'samples', (item, path): BattleInputSample => {
    const s = fields(item, path, ['timeUs', 'changes', 'focus', 'connected', 'disconnected']);
    const timeUs = microseconds(s.timeUs, path + '.timeUs');
    if (timeUs < lastTimeUs || timeUs > durationUs)
      fail(path + '.timeUs', 'outside recording order or duration');
    lastTimeUs = timeUs;
    const focus = s.focus;
    if (focus !== undefined && focus !== 'lost' && focus !== 'gained')
      fail(path + '.focus', 'unknown focus state');
    if (focus) focused = focus === 'gained';
    const connected =
      s.connected === undefined ? undefined : array(s.connected, path + '.connected', deviceId);
    const disconnected =
      s.disconnected === undefined
        ? undefined
        : array(s.disconnected, path + '.disconnected', deviceId);
    unique([...(connected ?? []), ...(disconnected ?? [])], path);
    for (const id of connected ?? []) offline.delete(id);
    for (const id of disconnected ?? []) offline.add(id);
    const batch = changes(s.changes, path + '.changes', focus === 'gained');
    if (batch.some(c => !focused || offline.has(c.device)))
      fail(path + '.changes', 'device or window unavailable');
    if (
      batch.some(
        c =>
          connected?.includes(c.device) &&
          battleInputValueKind(kinds.get(c.device)!, c.code) === 'delta',
      )
    )
      fail(path + '.changes', 'relative movements have no reconnect baseline');
    return {
      timeUs,
      changes: batch,
      ...(focus && { focus }),
      ...(connected && { connected }),
      ...(disconnected && { disconnected }),
    };
  });
  return {
    kind: 'battleInputRecording',
    version: 1,
    durationUs,
    devices,
    bindings,
    initial,
    samples,
  };
}

export type BattleInputTrackIndex = 0 | 1 | 2 | 3;

type BattleAttackTransition =
  { readonly pressed: true } | { readonly pressed: false; readonly reset?: true };

export interface BattleSlotSkillChange {
  readonly trackIndex: BattleInputTrackIndex;
  readonly pressIndex: number;
  readonly kind: 'press' | 'release' | 'cancel';
}

export interface BattleInputFrame {
  readonly frame: number;
  /** End-of-recording cleanup has no physical sample. */
  readonly sampleIndex: number | null;
  readonly attack?: BattleAttackTransition;
  /** Slot button transitions; the battle processes a short or long hold using its own state. */
  readonly slotSkillChanges?: readonly BattleSlotSkillChange[];
  readonly comboPressed?: true;
  readonly jumpPressed?: true;
  /** Dedicated ultimate buttons request their slot directly on press. */
  readonly ultimateRequests?: readonly {
    readonly trackIndex: BattleInputTrackIndex;
    readonly pressIndex: number;
  }[];
  /** A fresh press of a binding for the ordinary dodge action. */
  readonly dodgePressed?: true;
  /** Effective directional input in the physical snapshot that requested a dodge. */
  readonly hasMovementInput?: true;
  /** Clicks completed at this sample; pressIndex identifies the main button's original press. */
  readonly switchRequests?: readonly {
    readonly trackIndex: BattleInputTrackIndex | 'next';
    readonly pressIndex: number;
  }[];
}

const trackIndices = [0, 1, 2, 3] as const;
const switchActions = new Map(trackIndices.map(index => ['switch' + (index + 1), index]));
const slotActions = new Map(trackIndices.map(index => ['slotSkill' + (index + 1), index]));
const ultimateActions = new Map(trackIndices.map(index => ['slotUltimate' + (index + 1), index]));
const moveButtons = new Set(['moveForward', 'moveBack', 'moveLeft', 'moveRight']);

/** Resolve the recorded bindings once per physical sample. Battle execution chooses the resulting action. */
export function projectBattleInputFrames(
  recording: BattleInputRecording,
  fps: number,
): BattleInputFrame[] {
  if (!Number.isSafeInteger(fps) || fps <= 0)
    throw new Error('Expected a positive integral frame rate');
  const deviceKinds = new Map(recording.devices.map(d => [d.id, d.kind]));
  interface ControlSignal {
    id: string;
    pressPoint?: number;
    releasePoint?: number;
  }
  const controls = new Map<string, Map<string, ControlSignal[]>>();
  function register(
    control: BattleInputBindingControl,
    action: string,
    expected: 'button' | 'stick' = 'button',
  ): string {
    const kind = battleInputValueKind(deviceKinds.get(control.device)!, control.code);
    if (kind === 'trigger' && expected === 'button') {
      if (control.pressPoint === undefined || control.releasePoint === undefined)
        throw new Error(
          `${action}: ${control.device}/${control.code} requires a recorded pressPoint and releasePoint`,
        );
    } else if (kind !== expected) {
      throw new Error(
        `${action} requires a ${expected} control, got ${control.device}/${control.code}`,
      );
    }
    let device = controls.get(control.device);
    if (!device) controls.set(control.device, (device = new Map()));
    const id =
      control.pressPoint === undefined
        ? keyOf(control)
        : JSON.stringify([control.device, control.code, control.pressPoint, control.releasePoint]);
    const signals = device.get(control.code) ?? [];
    if (!signals.some(signal => signal.id === id)) {
      signals.push({ id, pressPoint: control.pressPoint, releasePoint: control.releasePoint });
      device.set(control.code, signals);
    }
    return id;
  }
  const bindings = recording.bindings.flatMap(binding => {
    const isMovement = moveButtons.has(binding.action);
    const switchIndex =
      binding.action === 'switchNext' ? ('next' as const) : switchActions.get(binding.action);
    const slotIndex = slotActions.get(binding.action);
    if (
      !isMovement &&
      switchIndex === undefined &&
      slotIndex === undefined &&
      !ultimateActions.has(binding.action) &&
      !['attack', 'dash', 'combo', 'jump'].includes(binding.action)
    )
      return [];
    const required = binding.controls.map(c => register(c, binding.action));
    return [
      {
        action: binding.action,
        isMovement,
        switchIndex,
        slotIndex,
        main: required.at(-1)!,
        modifiers: required.slice(0, -1),
        blocked: (binding.unless ?? []).map(c => register(c, binding.action)),
        requiredDevices: binding.controls.map(c => c.device),
        active: false,
        clickPressIndex: null as number | null,
        missingSlotRelease: null as number | null,
      },
    ];
  });
  const movementAxes = recording.bindings.flatMap(binding => {
    if (binding.action !== 'moveX' && binding.action !== 'moveY') return [];
    const axes = binding.controls.filter(
      c => battleInputValueKind(deviceKinds.get(c.device)!, c.code) === 'stick',
    );
    if (axes.length !== 1) throw new Error(`${binding.action} requires one stick axis`);
    const axis = axes[0]!;
    const right = axis.code.startsWith('Right');
    return [
      {
        axis: register(axis, binding.action, 'stick'),
        stick: keyOf({ device: axis.device, code: right ? 'RightStick' : 'LeftStick' }),
        dimension: binding.action === 'moveX' ? 0 : 1,
        modifiers: binding.controls.filter(c => c !== axis).map(c => register(c, binding.action)),
        blocked: (binding.unless ?? []).map(c => register(c, binding.action)),
      },
    ];
  });
  const values = new Map<string, number>();
  function updateControl(
    change: BattleInputChange,
    edges?: { pressed: Set<string>; released: Set<string> },
  ) {
    for (const signal of controls.get(change.device)?.get(change.code) ?? []) {
      const wasHeld = values.has(signal.id);
      let value = change.value;
      if (signal.pressPoint !== undefined) {
        value = Number(value >= signal.pressPoint || (wasHeld && value > signal.releasePoint!));
      }
      if (value === 0) {
        if (wasHeld) edges?.released.add(signal.id);
        values.delete(signal.id);
      } else {
        if (value === 1 && !wasHeld) edges?.pressed.add(signal.id);
        values.set(signal.id, value);
      }
    }
  }
  for (const change of recording.initial) updateControl(change);
  function hasMovement(held: Set<string>): boolean {
    if (
      held.has('moveForward') !== held.has('moveBack') ||
      held.has('moveLeft') !== held.has('moveRight')
    )
      return true;
    const sticks = new Map<string, [number, number]>();
    for (const input of movementAxes) {
      const value = values.get(input.axis);
      if (
        !value ||
        !input.modifiers.every(key => values.has(key)) ||
        input.blocked.some(key => values.has(key))
      )
        continue;
      const vector = sticks.get(input.stick) ?? [0, 0];
      vector[input.dimension] = Math.max(vector[input.dimension]!, Math.abs(value));
      // The game's Xbox XInput layout configures both sticks with a 0.25 radial dead zone.
      if (Math.hypot(vector[0], vector[1]) > 0.25) return true;
      sticks.set(input.stick, vector);
    }
    return false;
  }

  const frames: BattleInputFrame[] = [];
  function frameAt(timeUs: number) {
    const frame = Number((BigInt(timeUs) * BigInt(fps) + 999_999n) / 1_000_000n);
    if (!Number.isSafeInteger(frame)) throw new Error('Input frame exceeds safe integer range');
    return frame;
  }
  let previouslyHeld = new Set<string>();
  const slotPresses = new Map<BattleInputTrackIndex, { index: number; missingRelease: boolean }>();
  function readSlotChanges(
    held: Set<BattleInputTrackIndex>,
    released: Set<BattleInputTrackIndex>,
    missingRelease: Set<BattleInputTrackIndex>,
    sampleIndex: number | null,
  ): BattleSlotSkillChange[] {
    const changes: BattleSlotSkillChange[] = [];
    for (const trackIndex of trackIndices) {
      const press = slotPresses.get(trackIndex);
      if (held.has(trackIndex)) {
        if ((!press || press.missingRelease) && sampleIndex !== null) {
          slotPresses.set(trackIndex, { index: sampleIndex, missingRelease: false });
          changes.push({ trackIndex, pressIndex: sampleIndex, kind: 'press' });
        }
      } else if (press && !released.has(trackIndex) && missingRelease.has(trackIndex)) {
        // The controller's OnRelease checker skipped the main edge. The HUD can still time out.
        press.missingRelease = true;
      } else if (press) {
        changes.push({
          trackIndex,
          pressIndex: press.index,
          kind: released.has(trackIndex) ? 'release' : 'cancel',
        });
        slotPresses.delete(trackIndex);
      }
    }
    return changes;
  }
  // A device may be unplugged after its button was released but before the battle consumed the request.
  const lastAttackDevices = new Set<string>();
  for (const [sampleIndex, sample] of recording.samples.entries()) {
    if (
      !sample.focus &&
      !sample.connected?.length &&
      !sample.disconnected?.length &&
      !sample.changes.some(control => controls.get(control.device)?.has(control.code))
    )
      continue;
    if (sample.focus !== undefined) {
      values.clear();
      for (const binding of bindings) {
        binding.active = false;
        binding.clickPressIndex = null;
        binding.missingSlotRelease = null;
      }
    }
    if (sample.focus === 'lost') {
      previouslyHeld.clear();
      lastAttackDevices.clear();
      const slotSkillChanges = readSlotChanges(new Set(), new Set(), new Set(), sampleIndex);
      frames.push({
        frame: frameAt(sample.timeUs),
        sampleIndex,
        attack: { pressed: false, reset: true },
        ...(slotSkillChanges.length && { slotSkillChanges }),
      });
      continue;
    }
    const resynced = new Set([...(sample.connected ?? []), ...(sample.disconnected ?? [])]);
    for (const device of resynced) {
      for (const signals of controls.get(device)?.values() ?? []) {
        for (const signal of signals) values.delete(signal.id);
      }
    }
    const edges = { pressed: new Set<string>(), released: new Set<string>() };
    for (const control of sample.changes) {
      updateControl(
        control,
        sample.focus === 'gained' || resynced.has(control.device) ? undefined : edges,
      );
    }

    const held = new Set<string>();
    const slotHeld = new Set<BattleInputTrackIndex>();
    const slotReleased = new Set<BattleInputTrackIndex>();
    const missingSlotRelease = new Set<BattleInputTrackIndex>();
    const switchRequests: { trackIndex: BattleInputTrackIndex | 'next'; pressIndex: number }[] = [];
    for (const binding of bindings) {
      if (!binding.isMovement && binding.requiredDevices.some(device => resynced.has(device))) {
        binding.active = false;
        binding.clickPressIndex = null;
        binding.missingSlotRelease = null;
        continue;
      }
      const eligible =
        binding.modifiers.every(key => values.has(key)) &&
        !binding.blocked.some(key => values.has(key));
      const down = edges.pressed.has(binding.main);
      const up = edges.released.has(binding.main);
      if (binding.switchIndex !== undefined) {
        // OnClick checks the modifier on both edges of the main button.
        if (down) binding.clickPressIndex = eligible ? sampleIndex : null;
        if (up) {
          if (
            eligible &&
            binding.clickPressIndex !== null &&
            !switchRequests.some(
              r => r.trackIndex === binding.switchIndex && r.pressIndex === binding.clickPressIndex,
            )
          ) {
            switchRequests.push({
              trackIndex: binding.switchIndex,
              pressIndex: binding.clickPressIndex,
            });
          }
          binding.clickPressIndex = null;
        }
        continue;
      }
      if (binding.slotIndex !== undefined) {
        if (eligible && down) {
          binding.active = true;
          binding.missingSlotRelease = null;
        }
        const press = slotPresses.get(binding.slotIndex);
        if (up && (binding.active || (press && binding.missingSlotRelease === press.index))) {
          if (eligible) {
            slotReleased.add(binding.slotIndex);
            binding.missingSlotRelease = null;
          } else binding.missingSlotRelease = press?.index ?? null;
          binding.active = false;
        }
        if (press && binding.missingSlotRelease === press.index)
          missingSlotRelease.add(binding.slotIndex);
        if (binding.active) slotHeld.add(binding.slotIndex);
        continue;
      }
      if (!values.has(binding.main) || !eligible) binding.active = false;
      else if (binding.isMovement || down) binding.active = true;
      if (binding.active) held.add(binding.action);
    }
    const slotSkillChanges = readSlotChanges(
      slotHeld,
      slotReleased,
      missingSlotRelease,
      sampleIndex,
    );
    let attack: BattleAttackTransition | undefined;
    const attackNow = held.has('attack');
    if (!attackNow && sample.disconnected?.some(id => lastAttackDevices.has(id))) {
      lastAttackDevices.clear();
      attack = { pressed: false, reset: true };
    } else if (attackNow !== previouslyHeld.has('attack')) {
      attack = { pressed: attackNow };
    }
    if (attackNow) {
      lastAttackDevices.clear();
      for (const binding of bindings) {
        if (binding.active && binding.action === 'attack')
          for (const id of binding.requiredDevices) lastAttackDevices.add(id);
      }
    }
    const dodgePressed = held.has('dash') && !previouslyHeld.has('dash');
    const comboPressed = held.has('combo') && !previouslyHeld.has('combo');
    const jumpPressed = held.has('jump') && !previouslyHeld.has('jump');
    const ultimateRequests = [...held]
      .flatMap(action => {
        const trackIndex = ultimateActions.get(action);
        return trackIndex === undefined || previouslyHeld.has(action)
          ? []
          : [{ trackIndex, pressIndex: sampleIndex }];
      })
      .sort((a, b) => a.trackIndex - b.trackIndex);
    if (switchRequests.length > 1)
      switchRequests.sort(
        (a, b) =>
          (a.trackIndex === 'next' ? 4 : a.trackIndex) -
            (b.trackIndex === 'next' ? 4 : b.trackIndex) || a.pressIndex - b.pressIndex,
      );
    if (
      attack ||
      dodgePressed ||
      comboPressed ||
      jumpPressed ||
      ultimateRequests.length ||
      switchRequests.length ||
      slotSkillChanges.length
    ) {
      frames.push({
        frame: frameAt(sample.timeUs),
        sampleIndex,
        ...(attack && { attack }),
        ...(comboPressed && { comboPressed: true }),
        ...(jumpPressed && { jumpPressed: true }),
        ...(ultimateRequests.length && { ultimateRequests }),
        ...(slotSkillChanges.length && { slotSkillChanges }),
        ...(dodgePressed && { dodgePressed: true }),
        ...(dodgePressed && hasMovement(held) && { hasMovementInput: true }),
        ...(switchRequests.length && { switchRequests }),
      });
    }
    previouslyHeld = held;
  }
  const slotSkillChanges = readSlotChanges(new Set(), new Set(), new Set(), null);
  if (previouslyHeld.has('attack') || slotSkillChanges.length)
    frames.push({
      frame: frameAt(recording.durationUs),
      sampleIndex: null,
      ...(previouslyHeld.has('attack') && { attack: { pressed: false } }),
      ...(slotSkillChanges.length && { slotSkillChanges }),
    });
  return frames;
}

/** Attack-only view for callers that validate recorded attack references. */
export function projectAttackInputFrames(
  recording: BattleInputRecording,
  fps: number,
): BattleAttackInputFrame[] {
  const attacks: BattleAttackInputFrame[] = [];
  for (const { frame, sampleIndex, attack } of projectBattleInputFrames(recording, fps)) {
    if (!attack) continue;
    if (!attack.pressed) attacks.push({ frame, ...attack });
    else if (sampleIndex !== null) attacks.push({ frame, pressed: true, sampleIndex });
  }
  return attacks;
}
