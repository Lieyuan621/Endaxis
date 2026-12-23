// 战斗程序契约。结构、变体与编号表由 Rust 直接声明，网页在打包时读取同一份布局。
program! {
    struct ProjectileCallbackSchedule {
        event: ProjectileCallbackEvent,
        hit_kind: Option<ProjectileHitKind>,
        trigger_frames: Vec<Value>,
    }

    struct ProjectileLaunchSchedule {
        callbacks: Vec<ProjectileCallbackSchedule>,
        end_frame: Value,
    }

    struct Modifier { attribute: usize, slot: Slot, value: Value }

    // 仅引用已编译的程序和符号。一次替换全部排程，已提交部分必须与切面相符。
    struct InputTimeline {
        inputs: Vec<Input>,
        groups: Vec<InputChain>,
        trial: Option<PlacementTrial>,
        recording: Option<Recording>,
        items: Vec<ItemUse>,
        external: Vec<ExternalInput>,
        pickups: Vec<PickupInput>,
        dashes: Vec<DashInput>,
        switches: Vec<ControlSwitch>,
        target_switches: Vec<EnemySwitch>,
        origin_keys: Vec<usize>,
    }

    struct Program {
        timeline: InputTimeline,
        semantic_rules: Vec<SemanticRule>,
        initial: i32,
        end: i32,
        enemies: Vec<Enemy>,
        lifetimes: Vec<EnemyLife>,
        scene: Vec<SceneStart>,
        targeting: TargetRules,
        automatic_death: bool,
        control: ControlRules,
        skill_rules: SkillRules,
        automatic_pickup: bool,
        knock_down: KnockDownRules,
        first: usize,
        sampled: bool,
        marks: Vec<MarkNode>,
        seed: u32,
        sp: f64,
        max_sp: f64,
        returned: f64,
        regen: f64,
        sp_efficiency: f64,
        pause: f64,
        paused: f64,
        energy_self: f64,
        energy_other: f64,
        energy_on: bool,
        break_origin: usize,
        max_hp_key: usize,
        max_poise_key: usize,
        recovery_key: usize,
        recovery_scalar_key: usize,
        heal_output_key: usize,
        heal_taken_key: usize,
        defense_key: usize,
        attack_key: usize,
        panel_keys: PanelKeys,
        weakness_key: usize,
        physical_key: usize,
        ignite_key: usize,
        level_key: usize,
        max_energy_key: usize,
        poise_output_key: usize,
        poise_taken_key: usize,
        offset_frames: f64,
        arts_key: usize,
        energy_key: usize,
        combo_duration: f64,
        combos: Vec<Combo>,
        trigger_key: usize,
        smart_key: usize,
        count_key: usize,
        entity_keys: Vec<usize>,
        actors: Vec<Actor>,
        skills: Vec<Skill>,
        summons: Vec<Summon>,
        chance_key: usize,
        critical_key: usize,
        shelter_key: usize,
        reactions: Vec<Reaction>,
        consumed_type: usize,
        infliction_heat: usize,
        consumed_layer: usize,
        corrosion_key: usize,
        effects: Vec<Effect>,
        catalogs: Vec<BuffCatalog>,
        code: Vec<Instruction>,
        hits: Vec<Hit>,
        curves: Vec<Curve>,
    }

    // 队伍目录和敌人出入场规则。
    struct TargetRules {
        all: TagFilter,
        hostile: TagFilter,
        friendly: TagFilter,
        can_add_to_soul: TagFilter,
        party: Vec<usize>,
        slots: Vec<usize>,
    }

    struct EnemyLife {
        spawn: i32,
        death: Option<i32>,
        changes: Vec<Presence>,
        birth: Vec<BirthEffect>,
    }

    struct SceneStart {
        origin: usize,
        board: Vec<InitialValue>,
        text: Vec<TextAssignment>,
        entry: usize,
    }

    #[derive(Clone, PartialEq)]
    struct ItemUse {
        frame: i32,
        actor: usize,
        id: usize,
        item: usize,
        replace: Vec<usize>,
        buffs: Vec<BirthEffect>,
    }

    #[derive(Clone, PartialEq)]
    struct ExternalInput { frame: i32, actor: usize, operation: ExternalOperation }

    #[derive(Clone, PartialEq)]
    struct BirthEffect {
        effect: usize,
        origin: usize,
        board: Vec<InitialValue>,
        text: Vec<TextAssignment>,
    }

    struct Presence { frame: i32, present: bool }

    #[derive(Clone, PartialEq)]
    struct EnemySwitch { frame: i32, index: usize }

    struct Enemy {
        armor: f64,
        rank: usize,
        hp: f64,
        poise: f64,
        knots: Vec<f64>,
        recovery_frames: f64,
        enemy_tags: Vec<usize>,
        finisher_sp: f64,
        defense: f64,
        breaking: f64,
        level: f64,
        shelter: f64,
        resistances: Vec<DefenseScale>,
    }

    struct Infliction {
        element: usize,
        who: usize,
        attachment: usize,
        burst: usize,
        extra: bool,
        inverse: bool,
    }

    // 构筑完成的干员、技能槽及初始参数。
    struct Actor {
        upgrades: Vec<usize>,
        element: usize,
        element_code: Option<usize>,
        profession: Option<usize>,
        character_type: usize,
        hp: f64,
        primary: usize,
        secondary: usize,
        role: usize,
        weapon: usize,
        panel: RawPanel,
        vulnerable: usize,
        finisher: usize,
        stats: Vec<Stat>,
        bonuses: Vec<DamageBonus>,
        has_detail: bool,
        energy: f64,
        max_energy: f64,
        efficiency: f64,
        allowed_energy: Option<Vec<usize>>,
        attacks: Vec<usize>,
        combo_order: usize,
        modes: Vec<ActionMode>,
        dodge: usize,
        plunge: Option<PlungeConfig>,
        dash_buffs: Vec<DashBuff>,
        basic: usize,
        chain: Vec<usize>,
        breaking: usize,
        slots: Vec<SkillSlot>,
        catalog: Vec<SkillBinding>,
        cooldown_modifiers: Vec<CooldownModifier>,
        board: Vec<InitialValue>,
        text: Vec<TextAssignment>,
        initializers: Vec<Initializer>,
        hooks: Vec<Hook>,
    }

    struct SkillSlot {
        category: usize,
        key: usize,
        skill: usize,
        routed: bool,
        stable: Vec<usize>,
        variants: Vec<usize>,
    }

    struct Replacement {
        slot: usize,
        target: usize,
        revert: usize,
        inherit: bool,
        cache: Option<f64>,
    }

    struct ActionMode {
        key: usize,
        layer: usize,
        active: bool,
        attack: usize,
        cache: Option<f64>,
        expire: bool,
        chain: Option<Vec<usize>>,
    }

    struct PlungeConfig {
        start: usize,
        end: usize,
        apex_time: f64,
        apex_gravity: f64,
        duration: f64,
        down: f64,
        delay: f64,
        height: f64,
        gravity: f64,
        falling: f64,
        minimum: f64,
        offset: f64,
    }

    struct DashBuff { effect: usize, board: Vec<InitialValue>, text: Vec<TextAssignment> }

    #[derive(Clone, PartialEq)]
    struct DashInput {
        actor: usize,
        frame: i32,
        id: usize,
        backward: bool,
        success: bool,
        origin: usize,
    }

    struct InputChain { anchor: usize, casts: Vec<usize> }

    // 一次性试排只借用输入声明。是否接续、何时接续、递归段实际施放的技能由战斗现场决定。
    struct PlacementTrial { casts: Vec<usize>, mode: PlacementMode }

    // 同一帧内保留各设备的采样顺序。空帧由内核推进按住状态和预输入期限。
    struct Recording {
        from: i32,
        full_receipts: bool,
        probe: Option<Vec<JumpAnchor>>,
        frames: Vec<RecordedFrame>,
    }
    struct JumpAnchor { actor: usize, frame: i32 }
    struct RecordedFrame {
        frame: i32,
        control: Option<RecordedControl>,
        dodge: Option<RecordedDodge>,
        jump: Option<usize>,
        buttons: Vec<RecordedButton>,
        attacks: Vec<AttackEdge>,
        consumed: Vec<usize>,
    }
    struct RecordedControl { press: usize, target: ControlTarget }
    struct RecordedDodge { press: usize, moving: bool, id: usize, origin: usize }
    struct RecordedButton { press: usize, time_us: f64, edge: ButtonEdge }
    struct CommandTiming {
        ultimate: f64,
        cancel: f64,
        normal_skill: f64,
        attack: f64,
        dash: f64,
        perfect: f64,
    }

    struct DashTiming {
        offset: f64,
        interval: f64,
        repeat: f64,
        block: f64,
        allow: f64,
        perfect_block: f64,
        perfect_allow: f64,
        cooldown: f64,
    }

    struct SkillRules {
        dash: Option<DashTiming>,
        spent: f64,
        capacity: Option<f64>,
        overdraft: bool,
        combo_scale: usize,
        combo_recovery: usize,
        combo_extra: usize,
        normal_extra: usize,
        combo_cost: usize,
        normal_cost: usize,
        normal_gain: usize,
        power_gain: usize,
    }

    struct SharedSpModifier { attribute: usize, multiply: bool, refund: bool, value: Value }

    struct CooldownModifier { categories: Vec<usize>, value: f64 }

    struct SkillBinding {
        skill: usize,
        native: usize,
        category: usize,
        program: usize,
        transition: usize,
        additional: bool,
        commit: f64,
        period: f64,
        order: usize,
    }

    struct Stat { id: usize, factor: usize, value: f64 }

    struct DamageBonus {
        key: usize,
        source: usize,
        value: f64,
        deck: bool,
        addition: bool,
        element: usize,
        categories: Vec<usize>,
    }

    struct Reaction {
        who: usize,
        element: usize,
        inverse: bool,
        existing: usize,
        native: usize,
        def: usize,
        initial: Vec<InitialValue>,
        items: Vec<SettingItem>,
        inherit: usize,
        outputs: Vec<Output>,
    }

    struct Output { input: usize, output: usize }

    struct SettingItem {
        source: SettingSource,
        key: usize,
        column: Value,
        values: Vec<f64>,
        has_enhance: bool,
        unit: bool,
        enhance: f64,
        saturating: bool,
        denominator: f64,
    }

    struct Choice { value: Value, entry: usize }

    struct RawPanel {
        level: f64,
        attack: f64,
        percent: f64,
        flat: f64,
        defense: f64,
        intensity: f64,
        efficiency: f64,
        poise: f64,
        chance: f64,
        increase: f64,
        healing: Vec<HealBonus>,
    }

    struct HealBonus { output: bool, value: f64 }

    struct PanelKeys {
        will: usize,
        stagger: usize,
        speed: usize,
        slow: usize,
        turn: usize,
        damage: DamageTags,
        resistances: Vec<ResistanceKeys>,
    }

    struct ResistanceKeys {
        key: usize,
        taken: usize,
        stat: usize,
        element: usize,
        normal: usize,
        enhanced: usize,
        vulnerability: usize,
    }

    struct DamageClass { tag: usize, attribute: usize }

    struct DamageTags {
        normal: DamageClass,
        skill: DamageClass,
        combo: DamageClass,
        ultimate: DamageClass,
        fire_burst: DamageClass,
        electric_burst: DamageClass,
        cryo_burst: DamageClass,
        nature_burst: DamageClass,
        fire_abnormal: DamageClass,
        electric_abnormal: DamageClass,
        cryo_abnormal: DamageClass,
        nature_abnormal: DamageClass,
        broken: usize,
        power: usize,
        plunge: usize,
        dash: usize,
        fire_initial: usize,
        shatter: usize,
        weakness: usize,
        crush: usize,
        airborne: usize,
        knock_down: usize,
        fracture: usize,
    }

    struct DefenseScale { percent: f64, taken: f64 }

    struct BuffAttribute {
        selector: Selector,
        converted: bool,
        slot: Slot,
        value: Value,
    }

    struct ControlRules {
        commands: CommandTiming,
        cant_jump: TagFilter,
        finisher_enabled: usize,
        finisher_disabled: usize,
        gates: Option<InputGates>,
        switch_seconds: Option<f64>,
        enter: TagFilter,
        leave: TagFilter,
        keep: TagFilter,
    }

    #[derive(Clone, PartialEq)]
    struct ControlSwitch { frame: i32, actor: usize }

    struct InputGates {
        any: InputGate,
        channeling: InputGate,
        disarmed: InputGate,
        silence: InputGate,
        normal_except_additional: InputGate,
        normal: InputGate,
        combo: InputGate,
        dash: InputGate,
        immobilized: TagFilter,
        super_armor: usize,
    }

    struct InputGate { name: usize, filter: TagFilter, candidates: Vec<BlockingTag> }

    struct BlockingTag { key: usize, roots: Vec<usize> }

    // 玩家输入使用干员、技能和施放的局部编号。
    #[derive(Clone, PartialEq)]
    struct Input {
        seed: Option<u32>,
        seed_id: Vec<u32>,
        allowed_forms: Vec<usize>,
        action: usize,
        order: usize,
        plunge: bool,
        board: Vec<InitialValue>,
        automatic: bool,
        by_skill: bool,
        origin: usize,
        frame: i32,
        actor: usize,
        skill: usize,
    }

    struct Skill {
        switch_to_center: bool,
        tags: Vec<usize>,
        additional: bool,
        snapshots: Vec<usize>,
        text: Vec<TextAssignment>,
        object_cooldown: f64,
        origin: usize,
        native: usize,
        transition: usize,
        block: f64,
        active_boundary: bool,
        default_enemy: bool,
        costs: Vec<ResourceCost>,
        buff_cast: Option<BuffCast>,
        element: usize,
        order: usize,
        follow: usize,
        preserve: bool,
        record: f64,
        smart: Option<SmartTarget>,
        default_owner: bool,
        id: usize,
        category: usize,
        critical: f64,
        staggered: f64,
        duration: f64,
        exclusive: f64,
        cost_frame: f64,
        board: Vec<InitialValue>,
        timeline: Vec<Interval>,
    }

    struct ResourceCost { sp: bool, value: f64 }

    struct BuffCast {
        categories: Option<Vec<usize>>,
        locked: bool,
        cast: bool,
        condition: usize,
        entry: usize,
    }

    struct Interval { begin: f64, end: f64, pc: usize }

    struct Initializer {
        origin: usize,
        board: Vec<InitialValue>,
        text: Vec<TextAssignment>,
        action: Activation,
    }

    struct Combo {
        slot: usize,
        origin: usize,
        owner: usize,
        skill: usize,
        event: usize,
        entry: usize,
        initial: Vec<InitialValue>,
        text: Vec<TextAssignment>,
        capture: bool,
        input_source: bool,
        trigger: usize,
    }

    struct SemanticRule {
        event: usize,
        predicate: SemanticFilter,
        team: bool,
        priority: i32,
        skill_phase: bool,
        target: usize,
        trigger: usize,
        origin: usize,
        guard: Option<Check>,
        body: usize,
        board: Vec<InitialValue>,
        text: Vec<TextAssignment>,
        layers: usize,
        infliction: usize,
    }

    struct Hook {
        input_source: bool,
        trigger: usize,
        event: usize,
        priority: i32,
        origin: usize,
        pc: usize,
        board: Vec<InitialValue>,
    }

    struct Summon {
        id: usize,
        actor: usize,
        faction: usize,
        children: Vec<usize>,
        default_child: usize,
        infinite: bool,
        limited_count: bool,
        text: Vec<TextAssignment>,
        soul: Option<SoulDefinition>,
        release: f64,
        ttl: Value,
        max: Value,
        board: Vec<InitialValue>,
        tags: Vec<usize>,
        initializers: Vec<Initializer>,
        hooks: Vec<Hook>,
    }

    struct SoulDefinition {
        hp_key: usize,
        initial_damage: f64,
        initial_poise: f64,
        damage: Value,
        poise: Value,
        main_poise: bool,
        direct_buff: bool,
        individual_exclude: bool,
        individual_hit: bool,
        normal_only: bool,
        block_angle: f64,
    }

    struct CircularOrder { index: usize, count: usize, ascending: bool }

    struct Knot {
        time: f64,
        value: f64,
        incoming: f64,
        outgoing: f64,
        slope_in: f64,
        slope_out: f64,
        step_in: bool,
        step_out: bool,
    }

    struct Curve {
        slot: usize,
        bypass: bool,
        actor: usize,
        global: bool,
        scaled: bool,
        seconds: Value,
        constant: Value,
        influence: Value,
        keys: Vec<Knot>,
        priority: i32,
    }

    #[derive(Clone, PartialEq)]
    struct Assignment { key: usize, value: Value }
    #[derive(Clone, PartialEq)]
    struct InitialValue { key: usize, value: f64 }

    #[derive(Clone, PartialEq)]
    struct TextAssignment { key: usize, value: usize }

    // 指令地址从 1 开始，0 表示序列结束。
    struct Instruction { next: usize, op: Op }

    struct MarkNode {
        parent: usize,
        step: usize,
        key: usize,
        occurrence: usize,
        owner: MarkOwner,
        target: Option<MarkOwner>,
        critical: Option<bool>,
        weakness: Option<f64>,
    }

    struct Hit {
        snapshot: bool,
        instant: Vec<InstantModifier>,
        adjustments: Vec<Adjustment>,
        route: DamageRoute,
        default_actor: usize,
        can_critical: bool,
        buff_damage: bool,
        source: DamageSource,
        element: usize,
        tags: Vec<usize>,
        gameplay_tags: Vec<usize>,
        base: DamageBase,
        before_poise: bool,
        controlled_poise: bool,
        scale: Value,
        poise: Option<Value>,
        poise_multiplier: Option<Value>,
    }

    struct InstantModifier { side: usize, attribute: usize, slot: Slot, value: Value }

    struct TagPath { keys: Vec<usize> }

    struct TagFilter { mode: Match, tags: Vec<usize> }

    struct DamageModifier {
        gate: usize,
        side: usize,
        condition: usize,
        processors: Vec<DamageProcessor>,
    }

    struct Adjustment { side: usize, zone: usize, addition: Value }

    struct HealModifier { healer: bool, condition: usize, processors: Vec<HealProcessor> }

    struct PoiseModifier { side: usize, condition: usize, processors: Vec<PoiseProcessor> }

    struct PoiseProcessor { side: usize, slot: Slot, value: Value }

    struct ShieldRule {
        source: bool,
        attribute: usize,
        multiplier: Value,
        addition: Value,
        count: Value,
        infinite: bool,
        absorb_all: bool,
        remove_buff: bool,
        priority: bool,
        absorptions: Vec<Absorption>,
    }

    struct Absorption { element: usize, ratio: Value, scale: Value }

    struct Recovery {
        target: Target,
        healer: Option<Target>,
        always: bool,
        poise: bool,
        attribute: usize,
        target_attribute: bool,
        multiplier: Value,
        addition: Value,
        tags: Vec<usize>,
    }

    struct AttributeRead {
        key: usize,
        target: Target,
        base: Value,
        divisor: Value,
        multiplier: Value,
        floor: bool,
        field: ReadField,
    }

    struct Response { signal: usize, end: bool, entries: Vec<usize> }

    // Buff 生命周期使用有序的动作入口，空列表表示没有该阶段。
    struct Effect {
        exact_tags: Vec<usize>,
        on_enable: Vec<usize>,
        on_disable: Vec<usize>,
        release: Vec<usize>,
        before_enhance: Vec<usize>,
        dispelled: Vec<usize>,
        dispel_level: Option<usize>,
        immunity: Vec<TagFilter>,
        adding_cooldown: Option<Value>,
        ignore_cooldown: bool,
        clock: BuffClock,
        text: Vec<TextAssignment>,
        shared_sp: Vec<SharedSpModifier>,
        snapshots: Vec<usize>,
        timeline: Vec<Interval>,
        replacements: Vec<Replacement>,
        id: usize,
        group: usize,
        shields: Vec<ShieldRule>,
        ignite: Vec<Response>,
        stack: Stack,
        max: Value,
        priority: Value,
        duration: Value,
        interval: Value,
        wait: bool,
        count: Value,
        initial: Vec<InitialValue>,
        modifiers: Vec<BuffAttribute>,
        damage: Vec<DamageModifier>,
        healing: Vec<HealModifier>,
        poise: Vec<PoiseModifier>,
        tags: Vec<usize>,
        start: Vec<usize>,
        enable: Vec<usize>,
        enhanced: Vec<usize>,
        after: Vec<usize>,
        trigger: Vec<usize>,
        finish: Vec<usize>,
        hooks: Vec<Hook>,
        attachment: usize,
    }

    struct Area { maximum: Option<usize>, pickup: usize, enter: usize, exit: usize }

    #[derive(Clone, PartialEq)]
    struct PickupInput { frame: i32, actor: usize, group: usize }

    struct KnockDownRules {
        control: usize,
        path: Vec<usize>,
        immune: Option<TagFilter>,
        interruption: usize,
        time_addition: usize,
    }

    struct Enhancement { triggers: Vec<usize>, key: usize, op: MathOp, value: Value }
    struct Grant { effect: BuffReference, assign: Vec<Assignment>, text: Vec<TextAssignment>, enhancements: Vec<Enhancement> }

    struct BuffCatalog { entries: Vec<usize> }
    ;
    enum Activation {
        Sequence { entry: usize },
        Passive { enable: usize },
        Equipment { enable: usize, entry: usize, handlers: Vec<usize> },
    }
    enum SmartTarget {
        Enemy,
        Input,
        Trigger,
    }
    enum PlacementMode {
        Continuation,
        Compact,
        Recursive { terminal: usize, allowed: Vec<usize> },
    }
    enum ControlTarget {
        Actor { actor: usize },
        Next { rotation: Vec<usize> },
    }
    #[derive(Clone, Copy)]
    enum ButtonEdge {
        Press { actor: usize },
        Release { actor: usize },
        Cancel { actor: usize },
        Ultimate { actor: usize },
        Combo,
    }
    enum AttackEdge {
        Press { press: usize },
        Release,
        Reset,
    }
    enum MarkOwner {
        Operator { slot: usize },
        Enemy { index: usize },
        God,
        Instance { path: usize },
        Unavailable,
    }
    enum TextArg { Constant { value: usize }, Variable { key: usize } }
    enum BuffReference {
        Variable { key: usize, catalog: usize },
        Defined { index: usize },
        Missing { id: usize },
    }
    enum SemanticFilter {
        Any,
        From,
        To,
        Buff { ids: Option<Vec<usize>> },
        Attachment { tag: usize },
        Skill { key: usize },
        DamageTag { tag: usize },
        Physical { kinds: Vec<usize> },
        Element { kinds: Vec<usize> },
        Sp { source: usize, method: usize },
    }

    #[derive(Clone, Copy, PartialEq)]
    enum Value {
        Number { value: f64 },
        Variable { key: usize, fallback: Option<f64>, negate: bool },
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum SettingSource {
        Caster,
        BuffSource,
        BuffOwner,
        CurrentTarget,
        Enemy,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Stack {
        Unlimited,
        HighPriority,
        Stack,
        Enhance,
        Refresh,
        Extend,
        Modify,
        Unique,
        EnhanceAndRefresh,
        OverwriteDuration,
        EnhanceAndOverwriteDuration,
        HighPriorityWithMaxStack,
        TimedGrowingEnhance,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Slot {
        Addition,
        Multiplier,
        FinalAddition,
        FinalMultiplier,
        BaseAddition,
        BaseMultiplier,
        BaseFinalAddition,
        BaseFinalMultiplier,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Match {
        HasAny,
        HasAll,
        ExceptAny,
        ExceptAll,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Compare {
        Equal,
        NotEqual,
        Greater,
        GreaterOrEqual,
        Less,
        LessOrEqual,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum ProjectileCallbackEvent {
        Launch,
        Hit,
        Block,
        Reach,
        Finish,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum ProjectileHitKind {
        Collision,
        CollisionOrBlock,
        Arrival,
    }

    // 目标查询在动作执行时求值。
    enum Target {
        Current,
        Empty,
        Controlled,
        Party,
        Owner,
        Source,
        Caster,
        EventSource,
        Input,
        Enemy,
        Global,
        Flying,
        Archery,
        Group { key: usize },
        ImmediateSource { owner: Box<Target> },
        Main { owner: Box<Target> },
        Entity { owner: Box<Target> },
        Soul { owner: Box<Target> },
        Point { owner: Box<Target>, center: Box<Target>, direction: Box<Target> },
        Parts { base: Box<Target> },
        Limit { base: Box<Target>, max: usize },
        Except { include: Box<Target>, exclude: Box<Target> },
        Intersect { base: Box<Target>, parents: Box<Target> },
        Filtered { base: Box<Target>, query: TagFilter },
        Distance { base: Box<Target>, center: Box<Target>, op: Compare, threshold: Value },
        ByBuff { base: Box<Target>, query: BuffLookup, present: bool },
        ByFaction {
            owner: Box<Target>,
            explicit: Option<Vec<usize>>,
            ally: bool,
            alive: bool,
            unmarkable: bool,
            replace: bool,
        },
        EnemyTagged { query: TagFilter, global: bool, reverse: bool },
        SmartTag { owner: Box<Target>, query: TagFilter },
        SmartBuff { owner: Box<Target>, ids: Vec<usize> },
        Team { exclude: Option<Box<Target>> },
        Owned { owner: Box<Target>, same: bool, projectiles: bool },
        Lowest { caster: bool, current: bool, group: usize },
        EventTarget,
    }

    enum BuffLookup {
        Id { ids: Vec<usize> },
        Tag { query: TagFilter },
    }

    enum Deck {
        Attribute { id: usize },
        Operand { value: Value },
    }

    enum HealProcessor {
        Increase { healer: bool, addition: Value },
        Scale { multiplier: Value, count: Value },
    }

    enum Selector {
        Specific { key: usize },
        Main,
        Secondary,
        All,
    }

    enum ReadField {
        Attribute { selector: Selector, armed: bool, catalog: bool },
        CurrentHealth,
        MaxHealth,
        CurrentPoise,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum StoreField {
        Slot,
        Profession,
        Code,
        Character,
    }

    // 判断可以执行子序列，不预计算短路结果。
    enum Check {
        Not { inner: Box<Check> },
        All { checks: Vec<Check> },
        Any { checks: Vec<Check> },
        Probability { value: Value },
        Text { left: TextArg, right: TextArg },
        Character { target: Target, elements: Vec<usize> },
        GlobalCount { key: usize, op: Compare, value: Value },
        BuffValue {
            target: Target,
            query: BuffLookup,
            key: usize,
            save: usize,
            op: Compare,
            value: Value,
        },
        Pending { target: Target },
        Recorded,
        Finished { reasons: Vec<usize> },
        Custom { name: usize, save: usize },
        EntityReason { reasons: Vec<usize> },
        ProjectileDodge { value: bool },
        ProjectileImmunity { op: Compare, value: f64 },
        TransferredPart { query: TagFilter, save: usize },
        EntityPresent { same: bool, actor: usize },
        EntityRemaining { target: Target, op: Compare, value: Value, save: usize },
        Hit,
        Infliction { physical: bool, types: Vec<usize>, codes: Vec<usize>, save: usize },
        Consumed { enhanced: bool, op: Compare, value: Value, save: usize },
        Role { target: Target, weapon: bool, items: Vec<usize> },
        Attribute { target: Target, op: Compare, left: Deck, right: Deck },
        ObjectKind {
            target: Target,
            actor: bool,
            enemy: bool,
            entity: bool,
            projectile: bool,
            global: bool,
        },
        Same { first: Target, second: Target, subset: bool },
        Layers { op: Compare, value: Value },
        Constant { value: bool },
        Health { target: Target, ratio: bool, op: Compare, value: Value },
        SpGain { sources: Vec<usize>, methods: Vec<usize> },
        Main { target: Target },
        Count { target: Target, op: Compare, value: f64, alive: bool, save: usize },
        Tagged { target: Target, mode: Match, tags: Vec<usize> },
        Staggered { target: Target },
        Poise { target: Target, missing: bool, op: Compare, value: Value },
        Armor { target: Target, op: Compare, value: Value },
        Rank { target: Target, ranks: Vec<usize> },
        SameCast,
        Marker { cooldown: bool, id: TextArg, target: Target, absent: bool },
        Range { source: Target, target: Target, within: bool },
        Action { entry: usize },
        Compare { left: Value, op: Compare, right: Value },
        SkillId { ids: Vec<usize> },
        SkillType { origin: bool, types: Vec<usize>, additional: Option<bool> },
        CurrentSkillType { target: Target, types: Vec<usize>, additional: Option<bool> },
        SkillTags { tags: Vec<usize>, mode: Match },
        SkillDamage { elements: Vec<usize> },
        SkillInterrupted { reasons: Vec<usize> },
        Element { elements: Vec<usize> },
        EventBuff { ids: Vec<usize>, save: usize },
        EventTags { mode: Match, tags: Vec<usize>, save: usize },
        DamageTags { mode: Match, tags: Vec<usize>, exact: bool },
        DamageGameplayTags { mode: Match, tags: Vec<usize>, exact: bool },
        HealTags { mode: Match, tags: Vec<usize>, exact: bool },
        Overheal { requested: usize, actual: usize, excess: usize },
        HasBuff {
            target: Target,
            effects: Vec<usize>,
            tags: Vec<usize>,
            mode: Match,
            same: bool,
            distinct: bool,
            missing: bool,
            op: Compare,
            value: Value,
        },
    }

    enum DamageBase {
        Standard,
        Breaking { multiplier: f64 },
        Definite { value: Value, multiplier: Option<Value> },
        Attribute { key: usize, target: bool, addition: Value },
        Poise,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum DamageRoute {
        Normal,
        True,
        Fixed,
        LifeDrain,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum DamageSource {
        Caster,
        Owner,
        Source,
    }

    enum DamageProcessor {
        Zone { value: Adjustment },
        Multiply { after: bool, normal: bool, factor: f64 },
        Instant { values: Vec<InstantModifier> },
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum MathOp {
        Assign,
        Multiply,
        Add,
        Divide,
        Floor,
        Ceil,
        RoundToInt,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum PhysicalResult {
        Always,
        Success,
        Interrupted,
        SuccessAndInterrupted,
    }

    enum ObjectQuery {
        Current,
        Context { key: usize },
        Children { filters: Vec<TagFilter> },
    }

    enum TimeTarget {
        Query { target: Target },
        BuffOwner,
        Caster,
        Enemy,
        Controlled,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum ProjectileSelection {
        Dynamic,
        Current,
        Party,
        Controlled,
    }

    #[derive(Clone, PartialEq)]
    enum ExternalOperation {
        Hit,
        Cooldown { ready: bool },
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum BuffClock {
        Default,
        Global,
        Local,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum RepeatMode {
        Frame,
        Interval,
        Counted,
        Execute,
    }

    enum BuffAction {
        TriggerConsumption { source: Target, owner: Target, effect: usize, layers: Value },
        Custom { receivers: Target, source: Target, name: usize, value: Value },
        StopGlobal { ids: Vec<usize> },
        Terminate,
        ReadCollected { key: usize, save: usize },
        ModifyCollected { key: usize, direct: Option<Value>, multiplier: Value, add: Value },
        ReadEvent { key: usize, save: usize },
        Remaining { target: Target, query: Option<BuffLookup>, save: usize },
        ChangeTime {
            target: Option<Target>,
            query: Option<BuffLookup>,
            op: MathOp,
            value: Value,
        },
        Pause { paused: bool },
        Finish { reason: usize, source: Option<Target> },
        Dispel { source: Target, target: Target, level: usize, query: Option<TagFilter> },
        Hold { ids: Vec<usize> },
        Inherit { id: usize, successors: Vec<usize>, linked: bool, attach: bool },
    }

    // 动作只保留战斗需要的参数。
    enum Op {
        Call { body: usize, inline: bool },
        Listen { handlers: Vec<usize> },
        BuffAction { action: BuffAction },
        SlotElement { slot: Value, fallback: f64, key: usize },
        StoreField { field: StoreField, target: Target, key: usize },
        TimelineFrame { key: usize },
        Integer { key: usize, low: Value, high: Value },
        RecordCast,
        AddTags { target: Target, paths: Vec<TagPath>, anchor: Option<Target> },
        WatchTags { query: TagFilter, when: bool, body: usize },
        Test { condition: Check },
        Guard { condition: Check, body: usize },
        Switch { key: Value, choices: Vec<Choice>, always: bool },
        CurrentLayers { key: usize },
        CountBuff { target: Target, query: BuffLookup, key: usize, instances: bool, same: bool },
        Invert,
        ReadBuff {
            target: Target,
            query: BuffLookup,
            read: usize,
            key: usize,
        },
        ExitControl,
        Physical {
            multiplier: Value,
            multiplier_key: usize,
            ignore_key: usize,
            target: Target,
            source: Target,
            type_id: usize,
            knock_down: Option<Value>,
            airborne: bool,
            extra: bool,
            immune: Option<TagFilter>,
            result: PhysicalResult,
            no_guard: usize,
            reaction: usize,
            skip: bool,
            force: bool,
        },
        Mark {
            cooldown: bool,
            id: TextArg,
            target: Target,
            duration: Value,
            global: bool,
            finish: bool,
        },
        ReadSp { requested: usize, actual: usize },
        EnergyGain {
            from: Target,
            target: Target,
            value: Value,
            coef: Value,
            percent: bool,
            ignore: bool,
            tag: usize,
        },
        RestrictEnergy { target: Target, tags: Vec<usize>, clear: bool },
        RecoverDash { amount: Value, overdraft: bool },
        PerfectDodge,
        ComboWindow {
            skill: usize,
            owner: Option<Target>,
            context: usize,
            input: Option<Target>,
            trigger: Option<Target>,
        },
        ComboLock { duration: Value },
        ComboRing { early: Value, active: Value, body: usize },
        Animation { duration: f64, blend: f64, normal: bool, body: usize },
        ChangeSlot { change: Replacement, scoped: bool, linked: bool, duration: Option<Value> },
        ActionMode { mode: usize },
        MultiDash { count: Value },
        Gait { sprint: bool },
        Dashable,
        InheritAttack,
        PostSkill {
            caster: Option<Target>,
            input: Target,
            skill: usize,
            variable: usize,
            inherit: bool,
            skip: bool,
            check: bool,
        },
        GrantGlobal {
            // 场景本身施加全局效果时没有实体来源。
            source: Option<Target>,
            modifiers: Vec<SharedSpModifier>,
            count: Value,
            linked: bool,
            id: usize,
            cap: usize,
            duration: Value,
            board: Vec<InitialValue>,
            bind: Vec<Assignment>,
            grants: Vec<Grant>,
        },
        FinishParent,
        Affix,
        Ignite { target: Target, source: Target, signal: usize, key: usize },
        Each { target: Target, body: usize },
        Presentation,
        Any { conditions: Vec<Check> },
        Branch { condition: Check, yes: usize, no: usize, always: bool, probe: bool },
        Points { key: usize, count: Value, origin: Option<Target> },
        Merge { key: usize, sources: Vec<Target> },
        Pull { targets: Target, destination: Target, enemy: bool, always: bool },
        Find {
            target: Target,
            key: usize,
            owner: Option<Target>,
            center: Option<Target>,
            interval: Option<f64>,
        },
        Copy { target: Target, key: usize, main: bool, points: bool },
        Pick { source: usize, key: usize, index: Value },
        Transferred { source: Target, key: usize },
        Member { start: Value, key: usize, next: bool },
        Push { source: Target, targets: Target, point: Option<Target> },
        Ground { source: Target, key: usize, offset: f64, max: f64, hit: usize, miss: usize },
        Archery { count: Value, effect: usize, priority: TagFilter },
        Repeat {
            body: usize,
            mode: RepeatMode,
            each: bool,
            gap: f64,
            limit: usize,
            duration: f64,
        },
        Write { key: usize, op: MathOp, left: Value, right: Value, calculate: bool },
        Attribute { read: AttributeRead },
        OverrideRaw { target: Target, entries: Vec<Assignment> },
        HealthFloor { ratio: bool, value: Value, after: usize },
        Recover { formula: Recovery },
        ReadHeal { requested: usize, actual: usize },
        ReadDamage { key: usize, overflow: bool },
        ReadShield { key: usize, gained: bool, target: Target },
        ShieldUi { target: Target, maximum: Value, current: Value, remove: bool },
        Once { body: usize, key: usize },
        Channel {
            target: Target,
            body: usize,
            each: bool,
            gap: f64,
            per_target: f64,
            max: i32,
            catch_up: bool,
        },
        AdjustCooldown {
            target: Target,
            skill: usize,
            by_type: bool,
            value: Value,
            reduce: bool,
            ratio: bool,
        },
        Jump { destination: i32, condition: Check },
        Refresh,
        Setting { items: Vec<SettingItem> },
        Launch {
            projectile_id: usize,
            actor: usize,
            faction: usize,
            source_owner: bool,
            sync_time: bool,
            has_entity_board: bool,
            only_hit: Option<Target>,
            hit_filter: Option<TagFilter>,
            selection: ProjectileSelection,
            hit: bool,
            children: Vec<usize>,
            schedule: ProjectileLaunchSchedule,
            recycle: f64,
            inherit: bool,
            emitters: usize,
            targets: usize,
            initial: Vec<InitialValue>,
            assign: Vec<Assignment>,
        },
        SetRemaining { target: Target, value: Value },
        SetEntityTargets { target: Target },
        StartEntitySkill { key: usize },
        FindChildren {
            owner: Target,
            same: bool,
            empty: bool,
            filters: Vec<TagFilter>,
            order: Option<CircularOrder>,
            max: Option<usize>,
            key: usize,
        },
        Spawn {
            at: Target,
            source: Option<Target>,
            current_source: bool,
            current_target: bool,
            actor_target: bool,
            duration: Vec<Value>,
            definition: usize,
            child: usize,
            target: Target,
            key: usize,
            inherit: bool,
            inherit_cast: bool,
            multi: bool,
            source_death: bool,
            target_death: bool,
            finish: bool,
            text: Vec<TextAssignment>,
            assign: Vec<Assignment>,
        },
        SkillType { skill: usize, category: usize },
        AdoptEventSkill,
        Interrupt { target: Target },
        IgnoreGlobal {
            target: Option<Target>,
            objects: Vec<ObjectQuery>,
            actor: usize,
            ignore: bool,
            revert: bool,
        },
        Interruptible,
        FinishOwner { target: Target },
        Damage { hit: usize, target: Target, explicit: bool, always: bool },
        Clock {
            curve: usize,
            link: bool,
            ultimate: bool,
            attacker: Option<Target>,
            include_attacker: bool,
            include_target: bool,
            targets: Vec<TimeTarget>,
            objects: Vec<ObjectQuery>,
        },
        Distance { source: Target, target: Target, key: usize },
        PassiveUi { target: Target, value: Value },
        Apply {
            aura: Option<Area>,
            marker: usize,
            successors: Vec<usize>,
            count: Value,
            lifetime_cast: bool,
            target: Target,
            source: Target,
            grants: Vec<Grant>,
            linked: bool,
            child: bool,
            pass_groups: bool,
            delayed_input: usize,
            extra: bool,
            inherit: bool,
            icon: bool,
        },
        Remove {
            count: Value,
            limited: bool,
            target: Target,
            source: Target,
            filter: Target,
            specific: bool,
            reason: usize,
            ids: Vec<usize>,
            tags: Vec<usize>,
            mode: Match,
        },
        ForceStatus {
            extra: bool,
            source: Target,
            target: Target,
            tag: usize,
            native: usize,
            layers: Value,
            count: Value,
            effect: usize,
        },
        CharacterSignal { event: usize, element: usize, source: Option<Target> },
        CharacterInflict {
            target: Target,
            source: Target,
            count: Value,
            direct: bool,
            ignore_cooldown: bool,
            weak: usize,
            key: usize,
            effect: usize,
            element: usize,
        },
        Inflict { source: Option<Target>, target: Target, rule: Infliction },
        Burst { element: usize },
        CatalogBurst { element: usize, hit: usize, setting: SettingItem },
        TeamEnergy { coefficient: f64 },
        FinisherSp { from: Target, target: Target, coef: Value, source: usize, method: usize },
        Sp {
            from: Target,
            target: Target,
            main: bool,
            value: Value,
            coef: Value,
            source: usize,
            method: usize,
            refund: bool,
        },
        Basic {
            skills: Vec<usize>,
            cache: Option<Value>,
            expire: bool,
            local: bool,
            clear: bool,
        },
        Operable { skills: Vec<usize> },
    }

    table InterruptKind {
        default, enterFreeState, dash, castNextSkill, aiManual, mud, detachSkill,
        interruptAction,
    }

    table Faction {
        good, bad, neutral, unknown, invalid,
    }

    table Native {
        attack, normalSkill, comboSkill, ultimateSkill, breakingAttack, extraActiveSkill, dodge,
        passiveSkill, attachSkill,
    }

    table SpAttribute {
        gainEfficiency, normalAttackEfficiency, powerAttackEfficiency, spRecovery,
    }

    table MarkStep {
        action, operator, enemy, battle, abilityEntity, buff, globalBuff, hit,
    }

    table Category {
        basicAttack, battleSkill, comboSkill, ultimate, auxiliary, finisher, plungingAttack,
        dodge,
    }

    // 分发信号与输出回执使用各自的编号空间。
    table Signal {
        enterFight, enemyEnterFight, collectAddedBuffBlackboard, collectOutputBuffBlackboard,
        ownerSwitchToCenter, ownerSwitchToGuard, ownerHpZero, beforeSetHpDirectly, ownerDead,
        hpChanged, abilityEntitySpawned, abilityEntityFinished, abilityEntitySelfFinished,
        soulDisabled, projectileLaunched, beforeHitByProjectile, beforeTakeDamage,
        beforeCalculateDamage, beforeDamageAction, beforeOutputDamage,
        beforeTakePhysicalInfliction, afterTakePhysicalInfliction,
        beforeOutputPhysicalInfliction, afterOutputPhysicalInfliction, beforeOutputKnockDown,
        afterOutputKnockDown, beforeOutputInfliction, afterOutputInfliction,
        beforeOutputSpellBurst, beforeTakeSpellInfliction, afterTakeSpellInfliction,
        beforeTakeSpellAbnormal, afterTakeSpellAbnormal, squadTakeSpellAbnormal,
        beforeTakeInfliction, afterTakeInfliction, takeDamage, takeCriticalDamage, outputDamage,
        outputCriticalDamage, outputHeal, receiveHeal, afterAddedShield, poiseZero,
        poiseKnotBreak, beforeCastSkill, afterSkillApplyCost, skillEnd, skillInterrupted,
        beforeOutputBuff, beforeAddedBuffBeforeImmune, beforeOutputBuffBeforeImmune,
        beforeAddedBuff, outputBuff, addedBuff, finishedBuff, buffEndsEarly, buffEnhanceChanged,
        afterOutputWeaknessTriggered, weaknessSet, customAbilityEvent, afterKillEntity,
        buffConsumed, buffAbsorbed, buffAbsorbedFrameEnd, buffConsumedFrameEnd, skillSpGained,
        perfectDodge, beforeOutputPoiseDamage, beforeTakePoiseDamage, triggerDodge,
        beforeTakeKnockDown, beforeApplyPhysics, forceTriggerWeakness, afterTakeKnockDown,
        afterApplyPhysics, takePoiseDamage, poiseRecovered, beforeKillEntity,
        beforeTakeSpellBurst,
    }

    table Zone {
        product, normal, abnormalAndBurst, enhanced, combo, vulnerable, race,
    }

    table Side {
        attacker, defender,
    }

    table Reason {
        lifetime, other, absorbed, dispelled, ignite, early,
        stackingLimit, durationExpired, explicit, ownerFinished,
        sourceDied, targetDied, soulMainBodyDied, stackEvicted,
    }

    // 回执中的运行时身份采用跨平台一致的编号，网页只负责展开显示名。
    constants entity {
        ENEMY: 0,
        BATTLE: 0x3ffffffe,
        GOD: 0x3fffffff,
        ADDITIONAL_ENEMIES: 0x40000000,
        POINT: 0x80000000,
        NONE: 0xffffffff,
    }
}
