const CharacterOperations = {
  verina: {
    charId: 'verina',
    name: '维里奈',
    sources: [
      { id: '图1', region: '启动部分', transcript: '维神：切过来／3A + 大招／技能 + 跳A + 声骸' },
      { id: '图2', region: '循环部分1', transcript: '维神：变奏入场／大招 + 技能／跳A + 声骸' },
    ],
    sequences: [
      {
        id: 'verina-startup-default', sourceIds: ['图1'], phase: 'startup', kind: 'basic',
        entryConditions: ['switch'], exitConditions: [], status: 'verified',
        groups: [
          { optional: false, repeat: 3, actions: [{ raw: '3A', action: 'normal', variant: null, holdMs: null }] },
          { optional: false, repeat: 1, actions: [{ raw: '大招', action: 'ultimate', variant: null, holdMs: null }] },
          { optional: false, repeat: 1, actions: [
            { raw: '技能', action: 'resonance', variant: null, holdMs: null },
            { raw: '跳A', action: 'jump', variant: null, holdMs: null },
            { raw: '跳A', action: 'normal', variant: null, holdMs: null },
            { raw: '声骸', action: 'echo', variant: null, holdMs: null },
          ] },
        ],
      },
      {
        id: 'verina-loop-default', sourceIds: ['图2'], phase: 'loop', kind: 'basic',
        entryConditions: ['intro'], exitConditions: [], status: 'verified',
        groups: [
          { optional: false, repeat: 1, actions: [
            { raw: '大招', action: 'ultimate', variant: null, holdMs: null },
            { raw: '技能', action: 'resonance', variant: null, holdMs: null },
          ] },
          { optional: false, repeat: 1, actions: [
            { raw: '跳A', action: 'jump', variant: null, holdMs: null },
            { raw: '跳A', action: 'normal', variant: null, holdMs: null },
            { raw: '声骸', action: 'echo', variant: null, holdMs: null },
          ] },
        ],
      },
    ],
    questions: [],
  },
  encore: {
    charId: 'encore',
    name: '安可',
    sources: [
      { id: '安可图1', region: '操作流程', transcript: '安可：变奏入场／声骸／技能+4A／4A／技能+4A' },
      { id: '安可补充1', region: '用户文字补充', transcript: '启动轴和循环轴都是这个操作；声骸后面先接共鸣解放再接共鸣技能+4A' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'encore-' + phase + '-default', sourceIds: ['安可图1', '安可补充1'], phase, kind: 'basic',
      entryConditions: ['intro'], exitConditions: [], status: 'verified',
      groups: [
        { optional: false, repeat: 1, actions: [
          { raw: '声骸', action: 'echo', variant: null, holdMs: null },
          { raw: '共鸣解放', action: 'ultimate', variant: null, holdMs: null },
          { raw: '技能', action: 'resonance', variant: 'enhanced-resonance', holdMs: null },
        ] },
        { optional: false, repeat: 4, actions: [{ raw: '4A', action: 'normal', variant: null, holdMs: null }] },
        { optional: false, repeat: 4, actions: [{ raw: '4A', action: 'normal', variant: null, holdMs: null }] },
        { optional: false, repeat: 1, actions: [
          { raw: '技能', action: 'resonance', variant: 'enhanced-resonance', holdMs: null },
        ] },
        { optional: false, repeat: 4, actions: [{ raw: '4A', action: 'normal', variant: null, holdMs: null }] },
      ],
    })),
    questions: [],
  },
  yangyang: {
    charId: 'yangyang',
    name: '秧秧',
    sources: [{
      id: '秧秧图1', region: '启动轴与循环轴',
      transcript: '变奏入场／1A落地／大招+技能／重击+1A／重击+1A（或是跳+1A）／声骸',
    }],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'yangyang-' + phase + '-default', sourceIds: ['秧秧图1'], phase, kind: 'basic',
      entryConditions: ['intro'], exitConditions: [], status: 'verified',
      groups: [
        { optional: false, repeat: 1, actions: [
          { raw: '1A落地', action: 'normal', variant: null, holdMs: null, hint: '1A落地' },
        ] },
        { optional: false, repeat: 1, actions: [
          { raw: '大招', action: 'ultimate', variant: null, holdMs: null },
          { raw: '技能', action: 'resonance', variant: null, holdMs: null },
        ] },
        { optional: false, repeat: 1, actions: [
          { raw: '重击', action: 'heavy', variant: null, holdMs: null },
          { raw: '1A', action: 'normal', variant: null, holdMs: null },
        ] },
        { optional: false, repeat: 1, actions: [
          { raw: '重击', action: 'heavy', variant: null, holdMs: null },
          { raw: '1A', action: 'normal', variant: null, holdMs: null },
        ], alternatives: [{
          label: '跳+1A', repeat: 1, actions: [
            { raw: '跳', action: 'jump', variant: null, holdMs: null },
            { raw: '1A', action: 'normal', variant: null, holdMs: null },
          ],
        }] },
        { optional: false, repeat: 1, actions: [
          { raw: '声骸', action: 'echo', variant: null, holdMs: null },
        ] },
      ],
    })),
    questions: [],
  },
  sanhua: {
    charId: 'sanhua',
    name: '散华',
    sources: [{
      id: '散华补充1', region: '用户文字说明',
      transcript: '启动轴和循环轴是变奏入场后，再技能+大招+重击破冰，然后切人',
    }],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'sanhua-' + phase + '-default', sourceIds: ['散华补充1'], phase, kind: 'basic',
      entryConditions: ['intro'], exitConditions: ['switch'], status: 'verified',
      groups: [
        { optional: false, repeat: 1, actions: [
          { raw: '技能', action: 'resonance', variant: null, holdMs: null },
          { raw: '大招', action: 'ultimate', variant: null, holdMs: null },
          { raw: '重击破冰', action: 'heavy', variant: null, holdMs: null, hint: '重击破冰' },
        ] },
      ],
    })),
    questions: [],
  },
  jiyan: {
    charId: 'jiyan',
    name: '忌炎',
    sources: [{
      id: '忌炎补充1', region: '用户文字说明',
      transcript: '启动轴和循环轴：变奏入场 → 声骸 → 共鸣解放 → 9次平A → 切人',
    }],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'jiyan-' + phase + '-default', sourceIds: ['忌炎补充1'], phase, kind: 'basic',
      entryConditions: ['intro'], exitConditions: ['switch'], status: 'verified',
      groups: [
        { optional: false, repeat: 1, actions: [
          { raw: '声骸', action: 'echo', variant: null, holdMs: null },
          { raw: '共鸣解放', action: 'ultimate', variant: null, holdMs: null },
        ] },
        { optional: false, repeat: 9, actions: [
          { raw: '9次平A', action: 'normal', variant: null, holdMs: null, hint: '解放后平A' },
        ] },
      ],
    })),
    questions: [],
  },
  yinlin: {
    charId: 'yinlin',
    name: '吟霖',
    sources: [{
      id: '吟霖图1', region: '操作流程',
      transcript: '吟霖：变奏入场 → 技能+大招 → 二段技能 → 3A+强化重击 → 声骸',
    }],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'yinlin-' + phase + '-default', sourceIds: ['吟霖图1'], phase, kind: 'basic',
      entryConditions: ['intro'], exitConditions: [], status: 'verified',
      groups: [
        { optional: false, repeat: 1, actions: [
          { raw: '技能', action: 'resonance', variant: null, holdMs: null },
          { raw: '大招', action: 'ultimate', variant: null, holdMs: null },
          { raw: '二段技能', action: 'resonance', variant: null, holdMs: null, hint: '二段技能' },
        ] },
        { optional: false, repeat: 3, actions: [
          { raw: '3A', action: 'normal', variant: null, holdMs: null },
        ] },
        { optional: false, repeat: 1, actions: [
          { raw: '强化重击', action: 'heavy', variant: null, holdMs: null, hint: '强化重击' },
          { raw: '声骸', action: 'echo', variant: null, holdMs: null },
        ] },
      ],
    })),
    questions: ['原图未注明审判值或印记条件，强化重击能否触发待实战确认。'],
  },
  jinhsi: {
    charId: 'jinhsi',
    name: '今汐',
    sources: [
      { id: '今汐图1', region: '启动轴和循环轴',
        transcript: '第一轮：变奏入场→技能+4A→声骸+强化技能；第二轮：变奏入场→技能+4A→强化技能' },
      { id: '今汐补充1', region: '用户文字补充',
        transcript: '其他角色不管，默认其他角色→今汐→其他角色→今汐；第一轮变奏入场可以直接释放共鸣解放' },
      { id: '今汐图2', region: '用户补充技能图标', transcript: '技能+4A的技能：强化共鸣技能1' },
      { id: '今汐图3', region: '用户补充技能图标', transcript: '末尾强化技能：强化共鸣技能3' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'jinhsi-' + phase + '-default', sourceIds: ['今汐图1', '今汐补充1', '今汐图2', '今汐图3'],
      phase, kind: 'multi-visit', entryConditions: ['intro'], exitConditions: [], status: 'verified',
      visits: [true, false].map(first => ({
        entryConditions: ['intro'],
        groups: [
          ...(first ? [{ optional: true, repeat: 1, actions: [
            { raw: '共鸣解放', action: 'ultimate', variant: null, holdMs: null, hint: '第一轮可选：能量就绪才放' },
          ] }] : []),
          { optional: false, repeat: 1, actions: [
            { raw: '技能', action: 'resonance', variant: 'enhanced-resonance1', holdMs: null, hint: '技能（变奏后）' },
          ] },
          { optional: false, repeat: 4, actions: [
            { raw: '4A', action: 'normal', variant: null, holdMs: null },
          ] },
          { optional: false, repeat: 1, actions: [
            ...(first ? [{ raw: '声骸', action: 'echo', variant: null, holdMs: null }] : []),
            { raw: '强化技能', action: 'resonance', variant: 'enhanced-resonance3', holdMs: null, hint: '强化技能' },
          ] },
        ],
      })),
    })),
    questions: ['共鸣能量和变奏实际就绪情况与实战有关。'],
  },
  changli: {
    charId: 'changli',
    name: '长离',
    sources: [
      { id: '长离图1', region: '启动轴',
        transcript: '长离：技能+1A→其他角色→长离：变奏入场→1A→技能+声骸→1A→技能+1A→重击+大招→重击→切人输出' },
      { id: '长离图2', region: '循环轴',
        transcript: '长离：变奏入场→1A→技能+1A→其他角色→长离：变奏入场→1A→技能+声骸→1A→重击+大招→重击→切人输出' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'changli-' + phase + '-default', sourceIds: [phase === 'startup' ? '长离图1' : '长离图2'],
      phase, kind: 'multi-visit', placement: 'lead-first',
      entryConditions: ['intro'], exitConditions: ['switch'], status: 'verified',
      visits: [
        {
          entryConditions: [phase === 'startup' ? 'switch' : 'intro'],
          groups: [{ optional: false, repeat: 1, actions: [
            ...(phase === 'loop' ? [{ raw: '1A', action: 'normal', variant: null, holdMs: null }] : []),
            { raw: '技能', action: 'resonance', variant: null, holdMs: null },
            { raw: '1A', action: 'normal', variant: null, holdMs: null },
          ] }],
        },
        {
          entryConditions: ['intro'], exitConditions: ['switch'],
          groups: [{ optional: false, repeat: 1, actions: [
            { raw: '1A', action: 'normal', variant: null, holdMs: null },
            { raw: '技能', action: 'resonance', variant: null, holdMs: null },
            { raw: '声骸', action: 'echo', variant: null, holdMs: null },
            { raw: '1A', action: 'normal', variant: null, holdMs: null },
            ...(phase === 'startup' ? [
              { raw: '技能', action: 'resonance', variant: null, holdMs: null },
              { raw: '1A', action: 'normal', variant: null, holdMs: null },
            ] : []),
            { raw: '重击', action: 'heavy', variant: null, holdMs: null },
            { raw: '大招', action: 'ultimate', variant: null, holdMs: null },
            { raw: '重击', action: 'heavy', variant: null, holdMs: null },
          ] }],
        },
      ],
    })),
    questions: ['原图未标明心眼、离火或能量条件；变奏及特殊状态实际就绪情况待实战确认。'],
  },
  xiangliyao: {
    charId: 'xiangliyao',
    name: '相里要',
    sources: [{ id: '相里要图1', region: '启动轴与循环轴', transcript: '变奏入场→重击+技能→大招→技能+1A→强化技能→3A→强化技能→技能+1A→强化技能' }, { id: '相里要图2', region: '技能图标与用户确认', transcript: '三次普通技能使用基础图标；三次强化共鸣技能使用强化共鸣技能2图标' }],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'xiangliyao-' + phase + '-default', sourceIds: ['相里要图1', '相里要图2'], phase, kind: 'basic',
      entryConditions: ['intro'], exitConditions: [], status: 'verified',
      groups: [
        { optional: false, repeat: 1, actions: [
          { raw: '重击', action: 'heavy', variant: null, holdMs: null },
          { raw: '技能', action: 'resonance', variant: null, holdMs: null },
          { raw: '大招', action: 'ultimate', variant: null, holdMs: null },
          { raw: '技能', action: 'resonance', variant: null, holdMs: null, hint: '解放后技能' },
          { raw: '1A', action: 'normal', variant: null, holdMs: null },
          { raw: '强化技能', action: 'resonance', variant: 'enhanced-resonance2', holdMs: null, hint: '强化技能' },
        ] },
        { optional: false, repeat: 3, actions: [{ raw: '3A', action: 'normal', variant: null, holdMs: null }] },
        { optional: false, repeat: 1, actions: [
          { raw: '强化技能', action: 'resonance', variant: 'enhanced-resonance2', holdMs: null, hint: '强化技能' },
          { raw: '技能', action: 'resonance', variant: null, holdMs: null, hint: '解放后技能' },
          { raw: '1A', action: 'normal', variant: null, holdMs: null },
          { raw: '强化技能', action: 'resonance', variant: 'enhanced-resonance2', holdMs: null, hint: '强化技能' },
        ] },
      ],
    })),
    questions: ['原图未标明能量、幻方具体条件，实际触发需实战确认。'],
  },
  zhezhi: {
    charId: 'zhezhi',
    name: '折枝',
    sources: [
      { id: '折枝图1', region: '启动轴', transcript: '折枝：大招+A一轮→其他角色→折枝：变奏入场→技能+平A→强化技能三次→切主C输出' },
      { id: '折枝图2', region: '循环轴', transcript: '折枝：变奏入场→大招→其他角色→折枝：变奏入场→技能+平A→强化技能三次→切主C输出' },
      { id: '折枝补充1', region: '用户文字补充', transcript: 'A一轮=3A，其他角色不管' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'zhezhi-' + phase + '-default', sourceIds: [phase === 'startup' ? '折枝图1' : '折枝图2', '折枝补充1'],
      phase, kind: 'multi-visit', placement: 'lead-first',
      entryConditions: ['intro'], exitConditions: ['switch'], exitTarget: 'main-output', status: 'verified',
      visits: [
        {
          entryConditions: [phase === 'startup' ? 'switch' : 'intro'],
          groups: [
            { optional: false, repeat: 1, actions: [{ raw: '大招', action: 'ultimate', variant: null, holdMs: null }] },
            ...(phase === 'startup' ? [{ optional: false, repeat: 3, actions: [
              { raw: 'A一轮', action: 'normal', variant: null, holdMs: null },
            ] }] : []),
          ],
        },
        {
          entryConditions: ['intro'], exitConditions: ['switch'], exitTarget: 'main-output',
          groups: [
            { optional: false, repeat: 1, actions: [
              { raw: '技能', action: 'resonance', variant: null, holdMs: null },
              { raw: '平A', action: 'normal', variant: null, holdMs: null },
            ] },
            { optional: false, repeat: 3, actions: [
              { raw: '强化技能', action: 'resonance', variant: 'enhanced-resonance', holdMs: null },
            ] },
          ],
        },
      ],
    })),
    questions: ['原图未给出灵韵、能量及变奏实际就绪情况，需实战确认。'],
  },
  shorekeeper: {
    charId: 'shorekeeper',
    name: '守岸人',
    sources: [
      { id: '守岸人图1', region: '操作流程', transcript: '3A+技能；1A+重击+大招；A满协奏；放声骸切人' },
      { id: '守岸人补充1', region: '用户文字确认', transcript: '角色为守岸人。启动轴、循环轴相同；A满协奏默认3A，之后放声骸切人。' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'shorekeeper-' + phase + '-default', sourceIds: ['守岸人图1', '守岸人补充1'],
      phase, kind: 'basic', entryConditions: ['switch'], exitConditions: ['switch'], status: 'verified',
      groups: [
        { optional: false, repeat: 3, actions: [{ raw: '3A', action: 'normal', variant: null, holdMs: null }] },
        { optional: false, repeat: 1, actions: [
          { raw: '技能', action: 'resonance', variant: null, holdMs: null },
          { raw: '1A', action: 'normal', variant: null, holdMs: null },
          { raw: '重击', action: 'heavy', variant: null, holdMs: null },
          { raw: '大招', action: 'ultimate', variant: null, holdMs: null },
        ] },
        { optional: false, repeat: 3, actions: [
          { raw: 'A满协奏（默认3A）', action: 'normal', variant: null, holdMs: null, hint: '攒协奏（默认3A，需确认实际就绪）' },
        ] },
        { optional: false, repeat: 1, actions: [{ raw: '声骸', action: 'echo', variant: null, holdMs: null }] },
      ],
    })),
    questions: ['末段三次普攻为默认攒协奏动作，不能保证协奏已满，需实战确认。'],
  },
  camellya: {
    charId: 'camellya',
    name: '椿',
    sources: [
      { id: '椿图1', region: '两次出场', transcript: '变奏入场→技能+A几下；其他角色；变奏入场→技能+大招→A几下→一日花→技能+一直A→技能+声骸' },
      { id: '椿补充1', region: '用户文字确认', transcript: 'A几下默认3A，一直A默认5A。' },
      { id: '椿技能图标1', region: '用户图标确认', transcript: '一日花对应强化共鸣技能1（enhanced-resonance1）。' },
      { id: '椿技能图标2', region: '用户图标确认', transcript: '其余四次技能均使用普通技能图标。' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'camellya-' + phase + '-default', sourceIds: ['椿图1', '椿补充1', '椿技能图标1', '椿技能图标2'],
      phase, kind: 'multi-visit', entryConditions: ['intro'], exitConditions: [], status: 'verified',
      visits: [
        {
          entryConditions: ['intro'],
          groups: [
            { optional: false, repeat: 1, actions: [{ raw: '技能', action: 'resonance', variant: null, holdMs: null }] },
            { optional: false, repeat: 3, actions: [{ raw: 'A几下', action: 'normal', variant: null, holdMs: null }] },
          ],
        },
        {
          entryConditions: ['intro'],
          groups: [
            { optional: false, repeat: 1, actions: [
              { raw: '技能', action: 'resonance', variant: null, holdMs: null },
              { raw: '大招', action: 'ultimate', variant: null, holdMs: null },
            ] },
            { optional: false, repeat: 3, actions: [{ raw: 'A几下', action: 'normal', variant: null, holdMs: null }] },
            { optional: false, repeat: 1, actions: [
              { raw: '一日花', action: 'resonance', variant: 'enhanced-resonance1', holdMs: null, hint: '一日花' },
              { raw: '技能', action: 'resonance', variant: null, holdMs: null },
            ] },
            { optional: false, repeat: 5, actions: [{ raw: '一直A', action: 'normal', variant: null, holdMs: null }] },
            { optional: false, repeat: 1, actions: [
              { raw: '技能', action: 'resonance', variant: null, holdMs: null },
              { raw: '声骸', action: 'echo', variant: null, holdMs: null },
            ] },
          ],
        },
      ],
    })),
    questions: ['原图未指定红白形态或能量、协奏等资源，需实战确认。'],
  },
  carlotta: {
    charId: 'carlotta',
    name: '珂莱塔',
    sources: [
      { id: '珂莱塔图1', region: '两次出场', transcript: '首场技能×2；次场变奏入场、技能×2、重击、共鸣解放、平A五次（第五次触发解放二段）' },
      { id: '珂莱塔图2', region: '技能第一段', transcript: '基础共鸣技能图标。' },
      { id: '珂莱塔图3', region: '技能第二段', transcript: '共鸣技能二段图标。' },
      { id: '珂莱塔补图4', region: '解放后前4次平A', transcript: '用户补图确认解放普攻图标（ultimate-normal）。' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'carlotta-' + phase + '-default', sourceIds: ['珂莱塔图1', '珂莱塔图2', '珂莱塔图3', '珂莱塔补图4'],
      phase, kind: 'multi-visit', placement: 'lead-first', entryConditions: ['intro'], exitConditions: [], status: 'verified',
      visits: [
        {
          entryConditions: ['switch'],
          groups: [{ optional: false, repeat: 1, actions: [
            { raw: '技能图2', action: 'resonance', variant: null, holdMs: null },
            { raw: '技能图3', action: 'resonance', variant: 'resonance2', holdMs: null },
          ] }],
        },
        {
          entryConditions: ['intro'],
          groups: [
            { optional: false, repeat: 1, actions: [
              { raw: '技能图2', action: 'resonance', variant: null, holdMs: null },
              { raw: '技能图3', action: 'resonance', variant: 'resonance2', holdMs: null },
              { raw: '重击', action: 'heavy', variant: null, holdMs: null },
              { raw: '共鸣解放', action: 'ultimate', variant: null, holdMs: null },
            ] },
            { optional: false, repeat: 4, actions: [{ raw: '前4次平A', action: 'normal', variant: 'ultimate-normal', holdMs: null }] },
            { optional: false, repeat: 1, actions: [
              { raw: '第5次平A触发解放二段', action: 'ultimate', variant: 'ultimate2', input: 'Mouse0', holdMs: null, hint: '第5次平A触发解放二段' },
            ] },
          ],
        },
      ],
    })),
    questions: ['协奏、结晶及解放二段实际触发条件需实战验证。'],
  },
  roccia: {
    charId: 'roccia',
    name: '洛可可',
    sources: [
      { id: '洛可可图1', region: '启动与循环', transcript: '变奏入场→1A+大招→技能+3A→声骸→切主C。' },
      { id: '洛可可补充1', region: '角色更正', transcript: '用户确认本组操作属于洛可可，原珂莱塔操作保留。' },
      { id: '洛可可图2', region: '技能后3A', transcript: '用户提供的图标匹配跳跃攻击图标（jump-attack-normal），仍按平A键。' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'roccia-' + phase + '-default', sourceIds: ['洛可可图1', '洛可可补充1', '洛可可图2'],
      phase, kind: 'basic', entryConditions: ['intro'], exitConditions: ['switch'], exitTarget: 'main-output', status: 'verified',
      groups: [
        { optional: false, repeat: 1, actions: [
          { raw: '1A', action: 'normal', variant: null, holdMs: null },
          { raw: '大招', action: 'ultimate', variant: null, holdMs: null },
          { raw: '技能', action: 'resonance', variant: null, holdMs: null },
        ] },
        { optional: false, repeat: 3, actions: [{ raw: '3A', action: 'normal', variant: 'jump-attack-normal', holdMs: null }] },
        { optional: false, repeat: 1, actions: [{ raw: '声骸', action: 'echo', variant: null, holdMs: null }] },
      ],
    })),
    questions: ['实际协奏、资源及跳跃攻击触发条件需实战验证。'],
  },
  phoebe: {
    charId: 'phoebe',
    name: '菲比',
    sources: [
      { id: '菲比图1', region: '辅助形态启动与循环', transcript: '菲比首场长按技能＋大招→队友→菲比第二场技能→3A＋重击→3A＋重击→声骸→切主C。' },
      { id: '菲比图2', region: '两次技能图标', transcript: '两次技能均使用用户提供的基础共鸣技能图标。' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'phoebe-' + phase + '-support', sourceIds: ['菲比图1', '菲比图2'],
      phase, kind: 'multi-visit', placement: 'lead-first', form: 'support', formLabel: '辅助形态',
      entryConditions: ['switch'], exitConditions: ['switch'], exitTarget: 'main-output', status: 'verified',
      visits: [
        {
          entryConditions: ['switch'],
          groups: [{ optional: false, repeat: 1, actions: [
            { raw: '长按技能', action: 'resonance', variant: null, input: 'KeyE', holdMs: null, hint: '长按技能（辅助形态）' },
            { raw: '大招', action: 'ultimate', variant: null, holdMs: null },
          ] }],
        },
        {
          entryConditions: ['switch'], exitConditions: ['switch'], exitTarget: 'main-output',
          groups: [
            { optional: false, repeat: 1, actions: [{ raw: '技能', action: 'resonance', variant: null, holdMs: null }] },
            { optional: false, repeat: 3, actions: [{ raw: '3A', action: 'normal', variant: null, holdMs: null }] },
            { optional: false, repeat: 1, actions: [{ raw: '重击', action: 'heavy', variant: null, holdMs: null }] },
            { optional: false, repeat: 3, actions: [{ raw: '3A', action: 'normal', variant: null, holdMs: null }] },
            { optional: false, repeat: 1, actions: [{ raw: '重击', action: 'heavy', variant: null, holdMs: null }] },
            { optional: false, repeat: 1, actions: [{ raw: '声骸', action: 'echo', variant: null, holdMs: null }] },
          ],
        },
      ],
    })),
    questions: ['辅助形态、技能资源与长按时长需实战验证；未录入主C手法。'],
  },
  brant: {
    charId: 'brant',
    name: '布兰特',
    sources: [
      { id: '布兰特图1', region: '启动与循环', transcript: '变奏入场→大招→1A→重击一小会→一直A→强化共鸣技能。' },
      { id: '布兰特补充1', region: '操作术语', transcript: '重击一小会默认一次重击；布兰特这套的一直A为3A。' },
      { id: '布兰特图2', region: '末尾技能图标', transcript: '用户指定末招为强化共鸣技能，复用项目重命名后的 enhanced-resonance.png。' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'brant-' + phase + '-default', sourceIds: ['布兰特图1', '布兰特补充1', '布兰特图2'],
      phase, kind: 'basic', entryConditions: ['intro'], exitConditions: [], status: 'verified',
      groups: [
        { optional: false, repeat: 1, actions: [
          { raw: '大招', action: 'ultimate', variant: null, holdMs: null },
          { raw: '1A', action: 'normal', variant: null, holdMs: null },
          { raw: '重击一小会（一次重击）', action: 'heavy', variant: null, holdMs: null },
        ] },
        { optional: false, repeat: 3, actions: [{ raw: '一直A（3A）', action: 'normal', variant: null, holdMs: null }] },
        { optional: false, repeat: 1, actions: [
          { raw: '强化共鸣技能', action: 'resonance', variant: 'enhanced-resonance', holdMs: null, input: 'KeyE' },
        ] },
      ],
    })),
    questions: ['实际协奏、解放能量及喝彩与强化技能触发需实战验证。'],
  },
  cantarella: {
    charId: 'cantarella',
    name: '坎特蕾拉',
    sources: [
      { id: '坎特蕾拉操作图', region: '启动与循环', transcript: '变奏入场→技能①→大招→声骸→重击→技能②→3A→强化技能→打满协奏后切人。' },
      { id: '坎特蕾拉技能图1', region: '第一技能图标', transcript: '使用项目基础 resonance.png。' },
      { id: '坎特蕾拉技能图2', region: '第二技能图标', transcript: '使用项目 resonance2.png。' },
      { id: '坎特蕾拉补充1', region: '末段协奏操作', transcript: '打满协奏为2A。' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'cantarella-' + phase + '-default', sourceIds: ['坎特蕾拉操作图', '坎特蕾拉技能图1', '坎特蕾拉技能图2', '坎特蕾拉补充1'],
      phase, kind: 'basic', entryConditions: ['intro'], exitConditions: ['concerto-full', 'switch'], status: 'verified',
      groups: [
        { optional: false, repeat: 1, actions: [
          { raw: '技能①', action: 'resonance', variant: null, holdMs: null },
          { raw: '大招', action: 'ultimate', variant: null, holdMs: null },
          { raw: '声骸', action: 'echo', variant: null, holdMs: null },
          { raw: '重击', action: 'heavy', variant: null, holdMs: null },
          { raw: '技能②', action: 'resonance', variant: 'resonance2', holdMs: null },
        ] },
        { optional: false, repeat: 3, actions: [{ raw: '3A', action: 'normal', variant: null, holdMs: null }] },
        { optional: false, repeat: 1, actions: [
          { raw: '强化技能', action: 'resonance', variant: 'enhanced-resonance', holdMs: null },
          { raw: '末段2A', action: 'normal', variant: null, holdMs: null },
          { raw: '末段2A', action: 'normal', variant: null, holdMs: null, hint: '协奏满后切人（实际需确认）' },
        ] },
      ],
    })),
    questions: ['迷梦与协奏是否满足条件需实战验证；末段2A不保证满协奏，达成后切人。'],
  },
  zani: {
    charId: 'zani',
    name: '赞妮',
    sources: [
      { id: '赞妮操作图', region: '启动与循环', transcript: '队友打满协奏→技能＋1A→强化技能→共鸣解放→普攻→声骸→共鸣解放二段。' },
      { id: '赞妮补充1', region: '解放后普攻分组', transcript: '两组2次强化平A＋第3次平A终夜，然后声骸＋共鸣解放二段。' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'zani-' + phase + '-default', sourceIds: ['赞妮操作图', '赞妮补充1'],
      phase, kind: 'basic', entryConditions: ['intro'], entryHint: '队友协奏满后切入（实际需确认）', exitConditions: [], status: 'verified',
      groups: [
        { optional: false, repeat: 1, actions: [
          { raw: '技能', action: 'resonance', variant: null, holdMs: null },
          { raw: '1A', action: 'normal', variant: null, holdMs: null },
          { raw: '强化技能', action: 'resonance', variant: 'enhanced-resonance', holdMs: null },
          { raw: '共鸣解放首段', action: 'ultimate', variant: null, holdMs: null },
        ] },
        { optional: false, repeat: 2, actions: [
          { raw: '强化平A', action: 'normal', variant: 'enhanced-normal1', holdMs: null },
          { raw: '强化平A', action: 'normal', variant: 'enhanced-normal1', holdMs: null },
          { raw: '第三A（重斩·终夜）', action: 'normal', variant: 'heavy-finale', input: 'Mouse0', holdMs: null },
        ] },
        { optional: false, repeat: 1, actions: [
          { raw: '声骸', action: 'echo', variant: null, holdMs: null },
          { raw: '共鸣解放二段', action: 'ultimate', variant: 'ultimate2', holdMs: null },
        ] },
      ],
    })),
    questions: ['队友协奏、赞妮资源和灼焰状态实际是否就绪需实战验证。'],
  },
  ciaccona: {
    charId: 'ciaccona',
    name: '夏空',
    sources: [
      { id: '夏空操作图', region: '启动与循环', transcript: '变奏入场＋2A→跳跃＋3A→长按普攻→技能＋声骸→大招→切主C输出；奶妈攒协奏仅作入场条件。' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'ciaccona-' + phase + '-default', sourceIds: ['夏空操作图'],
      phase, kind: 'basic', entryConditions: ['intro'], exitConditions: ['switch'], exitTarget: 'main-output', status: 'verified',
      groups: [
        { optional: false, repeat: 2, actions: [{ raw: '2A', action: 'normal', variant: null, holdMs: null }] },
        { optional: false, repeat: 1, actions: [{ raw: '跳跃', action: 'jump', variant: null, input: 'Space', holdMs: null }] },
        { optional: false, repeat: 3, actions: [{ raw: '3A', action: 'normal', variant: null, holdMs: null }] },
        { optional: false, repeat: 1, actions: [
          { raw: '长按普攻', action: 'heavy', variant: null, input: 'Mouse0', hint: '长按普攻', holdMs: null },
          { raw: '技能', action: 'resonance', variant: null, holdMs: null },
          { raw: '声骸', action: 'echo', variant: null, holdMs: null },
          { raw: '大招', action: 'ultimate', variant: null, holdMs: null },
        ] },
      ],
    })),
    questions: ['实际协奏、空中动作与资源状态需实战确认；未指定长按毫秒数。'],
  },
  cartethyia: {
    charId: 'cartethyia',
    name: '卡提希娅',
    sources: [
      { id: '卡提希娅操作图', region: '启动与循环', transcript: '变奏→3A→技能→1A→大招→强化技能1→2A→强化技能2→一直A→二段大招。' },
      { id: '卡提希娅补充1', region: '解放后技能与普攻', transcript: '一段大招之后技能图标按照顺序为强化共鸣技能1，2；一直A为4A。' },
      { id: '卡提希娅补充2', region: '首段解放图标', transcript: '普通共鸣解放图标。' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'cartethyia-' + phase + '-default', sourceIds: ['卡提希娅操作图', '卡提希娅补充1', '卡提希娅补充2'],
      phase, kind: 'basic', entryConditions: ['intro'], exitConditions: [], status: 'verified',
      groups: [
        { optional: false, repeat: 3, actions: [{ raw: '3A', action: 'normal', variant: null, holdMs: null }] },
        { optional: false, repeat: 1, actions: [
          { raw: '技能', action: 'resonance', variant: null, holdMs: null },
          { raw: '1A', action: 'normal', variant: null, holdMs: null },
          { raw: '一段大招', action: 'ultimate', variant: null, holdMs: null },
          { raw: '强化技能1', action: 'resonance', variant: 'enhanced-resonance1', holdMs: null },
        ] },
        { optional: false, repeat: 2, actions: [{ raw: '2A', action: 'normal', variant: null, holdMs: null }] },
        { optional: false, repeat: 1, actions: [{ raw: '强化技能2', action: 'resonance', variant: 'enhanced-resonance2', holdMs: null }] },
        { optional: false, repeat: 4, actions: [{ raw: '一直A（4A）', action: 'normal', variant: null, holdMs: null }] },
        { optional: false, repeat: 1, actions: [{ raw: '二段大招', action: 'ultimate', variant: 'ultimate2', holdMs: null }] },
      ],
    })),
    questions: ['实际形态、资源、风蚀和协奏需实战确认。'],
  },
  lupa: {
    charId: 'lupa',
    name: '露帕',
    sources: [
      { id: '露帕操作图', region: '启动与循环', transcript: '技能×2→大招→一直A→强化共鸣技能。' },
      { id: '露帕补充', region: '技能编号与普攻次数', transcript: '一直A为6A，技能×2按顺序为共鸣技能1、共鸣技能2，强化共鸣技能为2。' },
      { id: '露帕强化技能图标', region: '强化共鸣技能2', transcript: '对应项目 enhanced-resonance2.png。' },
    ],
    sequences: ['startup', 'loop'].map(phase => ({
      id: 'lupa-' + phase + '-default',
      sourceIds: ['露帕操作图', '露帕补充', '露帕强化技能图标'],
      phase, kind: 'basic', entryConditions: ['switch'], exitConditions: [], status: 'verified',
      groups: [
        { optional: false, repeat: 1, actions: [
          { raw: '共鸣技能1', action: 'resonance', variant: null, holdMs: null },
          { raw: '共鸣技能2', action: 'resonance', variant: 'resonance2', holdMs: null },
          { raw: '大招', action: 'ultimate', variant: null, holdMs: null },
        ] },
        { optional: false, repeat: 6, actions: [{ raw: '一直A（6A）', action: 'normal', variant: null, holdMs: null }] },
        { optional: false, repeat: 1, actions: [{ raw: '强化共鸣技能2', action: 'resonance', variant: 'enhanced-resonance2', holdMs: null }] },
      ],
    })),
    questions: ['实际狼焰、资源与入场协奏需实战确认。'],
  },
  phrolova: {
    "charId": "phrolova",
    "name": "弗洛洛",
    "sources": [
      {
        "id": "弗洛洛启动图",
        "region": "启动轴",
        "transcript": "3A+强化A→声骸+技能+强化A→3A+强化A→重击→大招。"
      },
      {
        "id": "弗洛洛循环图",
        "region": "循环轴",
        "transcript": "1A+强化A→声骸+技能+强化A→3A+强化A→重击→大招。"
      },
      {
        "id": "弗洛洛图标补充",
        "region": "大招图标",
        "transcript": "大招图标为共鸣解放2。"
      }
    ],
    "sequences": [
      {
        "id": "phrolova-startup-default",
        "sourceIds": [
          "弗洛洛启动图",
          "弗洛洛图标补充"
        ],
        "phase": "startup",
        "kind": "basic",
        "entryConditions": [
          "switch"
        ],
        "exitConditions": [],
        "status": "verified",
        "groups": [
          {
            "optional": false,
            "repeat": 3,
            "actions": [
              {
                "raw": "3A",
                "action": "normal",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "强化A",
                "action": "normal",
                "variant": "enhanced-normal",
                "holdMs": null
              },
              {
                "raw": "声骸",
                "action": "echo",
                "variant": null,
                "holdMs": null
              },
              {
                "raw": "技能",
                "action": "resonance",
                "variant": null,
                "holdMs": null
              },
              {
                "raw": "强化A",
                "action": "normal",
                "variant": "enhanced-normal",
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 3,
            "actions": [
              {
                "raw": "3A",
                "action": "normal",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "强化A",
                "action": "normal",
                "variant": "enhanced-normal",
                "holdMs": null
              },
              {
                "raw": "重击",
                "action": "heavy",
                "variant": null,
                "holdMs": null
              },
              {
                "raw": "大招",
                "action": "ultimate",
                "variant": "ultimate2",
                "holdMs": null
              }
            ]
          }
        ]
      },
      {
        "id": "phrolova-loop-default",
        "sourceIds": [
          "弗洛洛循环图",
          "弗洛洛图标补充"
        ],
        "phase": "loop",
        "kind": "basic",
        "entryConditions": [
          "switch"
        ],
        "exitConditions": [],
        "status": "verified",
        "groups": [
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "1A",
                "action": "normal",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "强化A",
                "action": "normal",
                "variant": "enhanced-normal",
                "holdMs": null
              },
              {
                "raw": "声骸",
                "action": "echo",
                "variant": null,
                "holdMs": null
              },
              {
                "raw": "技能",
                "action": "resonance",
                "variant": null,
                "holdMs": null
              },
              {
                "raw": "强化A",
                "action": "normal",
                "variant": "enhanced-normal",
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 3,
            "actions": [
              {
                "raw": "3A",
                "action": "normal",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "强化A",
                "action": "normal",
                "variant": "enhanced-normal",
                "holdMs": null
              },
              {
                "raw": "重击",
                "action": "heavy",
                "variant": null,
                "holdMs": null
              },
              {
                "raw": "大招",
                "action": "ultimate",
                "variant": "ultimate2",
                "holdMs": null
              }
            ]
          }
        ]
      }
    ],
    "questions": [
      "实际定音、资源与形态需实战确认。"
    ]
  },
  augusta: {
    "charId": "augusta",
    "name": "奥古斯塔",
    "sources": [
      {
        "id": "奥古斯塔启动图",
        "region": "启动轴",
        "transcript": "开局等4秒；两轴主体一致。",
        "fileId": "libfile_bf63c013a55c81918edf01282fcba7f7"
      },
      {
        "id": "奥古斯塔循环图",
        "region": "循环轴",
        "transcript": "不含启动等待，图标逻辑与启动轴相同。",
        "fileId": "libfile_8add8c6fa12c819182ab30533d8f8ef9"
      },
      {
        "id": "强化技能示意",
        "region": "图标",
        "transcript": "强化共鸣技能按1、2、3顺序。",
        "fileId": "libfile_8dc8bed4af188191a248e468cb7f42ad"
      },
      {
        "id": "用户确认",
        "region": "输入和图标",
        "transcript": "强化重击后松手不另按键；普通解放图标，长按使用解放二段；8A用解放普攻图标，第9A触发解放三段，声骸后切队友。"
      }
    ],
    "sequences": [
      {
        "id": "augusta-startup-default",
        "sourceIds": [
          "奥古斯塔启动图",
          "强化技能示意",
          "用户确认"
        ],
        "phase": "startup",
        "kind": "basic",
        "entryConditions": [
          "intro"
        ],
        "exitConditions": [
          "switch"
        ],
        "status": "verified",
        "prelude": [
          {
            "type": "note",
            "text": "开局等待4秒",
            "advance": "auto",
            "duration": 4
          }
        ],
        "groups": [
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "强化重击＋松手",
                "action": "heavy",
                "variant": "enhanced-heavy",
                "holdMs": null,
                "hint": "松手（无新增按键）"
              },
              {
                "raw": "普通共鸣技能",
                "action": "resonance",
                "variant": null,
                "holdMs": null
              },
              {
                "raw": "强化重击＋松手",
                "action": "heavy",
                "variant": "enhanced-heavy",
                "holdMs": null,
                "hint": "松手（无新增按键）"
              },
              {
                "raw": "普通共鸣解放",
                "action": "ultimate",
                "variant": null,
                "holdMs": null
              },
              {
                "raw": "强化共鸣技能1",
                "action": "resonance",
                "variant": "resonance2",
                "holdMs": null
              },
              {
                "raw": "强化共鸣技能2",
                "action": "resonance",
                "variant": "resonance3",
                "holdMs": null
              },
              {
                "raw": "强化共鸣技能3",
                "action": "resonance",
                "variant": "enhanced-resonance3",
                "holdMs": null
              },
              {
                "raw": "长按共鸣解放二段",
                "action": "ultimate",
                "variant": "ultimate2",
                "holdMs": null,
                "input": "KeyR",
                "hint": "长按共鸣解放键（时长未标注）"
              }
            ]
          },
          {
            "optional": false,
            "repeat": 8,
            "actions": [
              {
                "raw": "解放期间8A",
                "action": "normal",
                "variant": "ultimate-normal",
                "holdMs": null,
                "input": "Mouse0"
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "第9A触发共鸣解放三段",
                "action": "ultimate",
                "variant": "ultimate3",
                "holdMs": null,
                "input": "Mouse0",
                "hint": "第9次平A触发解放三段"
              },
              {
                "raw": "声骸",
                "action": "echo",
                "variant": null,
                "holdMs": null
              }
            ]
          }
        ]
      },
      {
        "id": "augusta-loop-default",
        "sourceIds": [
          "奥古斯塔循环图",
          "强化技能示意",
          "用户确认"
        ],
        "phase": "loop",
        "kind": "basic",
        "entryConditions": [
          "intro"
        ],
        "exitConditions": [
          "switch"
        ],
        "status": "verified",
        "groups": [
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "强化重击＋松手",
                "action": "heavy",
                "variant": "enhanced-heavy",
                "holdMs": null,
                "hint": "松手（无新增按键）"
              },
              {
                "raw": "普通共鸣技能",
                "action": "resonance",
                "variant": null,
                "holdMs": null
              },
              {
                "raw": "强化重击＋松手",
                "action": "heavy",
                "variant": "enhanced-heavy",
                "holdMs": null,
                "hint": "松手（无新增按键）"
              },
              {
                "raw": "普通共鸣解放",
                "action": "ultimate",
                "variant": null,
                "holdMs": null
              },
              {
                "raw": "强化共鸣技能1",
                "action": "resonance",
                "variant": "resonance2",
                "holdMs": null
              },
              {
                "raw": "强化共鸣技能2",
                "action": "resonance",
                "variant": "resonance3",
                "holdMs": null
              },
              {
                "raw": "强化共鸣技能3",
                "action": "resonance",
                "variant": "enhanced-resonance3",
                "holdMs": null
              },
              {
                "raw": "长按共鸣解放二段",
                "action": "ultimate",
                "variant": "ultimate2",
                "holdMs": null,
                "input": "KeyR",
                "hint": "长按共鸣解放键（时长未标注）"
              }
            ]
          },
          {
            "optional": false,
            "repeat": 8,
            "actions": [
              {
                "raw": "解放期间8A",
                "action": "normal",
                "variant": "ultimate-normal",
                "holdMs": null,
                "input": "Mouse0"
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "第9A触发共鸣解放三段",
                "action": "ultimate",
                "variant": "ultimate3",
                "holdMs": null,
                "input": "Mouse0",
                "hint": "第9次平A触发解放三段"
              },
              {
                "raw": "声骸",
                "action": "echo",
                "variant": null,
                "holdMs": null
              }
            ]
          }
        ]
      }
    ],
    "questions": [
      "实战协奏、资源及解放触发条件未验证；未标注长按时长。"
    ]
  },
  iuno: {
    "charId": "iuno",
    "name": "尤诺",
    "sources": [
      {
        "id": "尤诺操作图",
        "region": "副C操作",
        "transcript": "变奏→共鸣技能2→声骸→跳跃切换形态1→普通大招→强化技能→3A→同强化技能→长按强化重击"
      },
      {
        "id": "图2",
        "region": "用户指定图标",
        "transcript": "共鸣技能2 resonance2.png"
      },
      {
        "id": "图3",
        "region": "用户指定图标",
        "transcript": "切换形态1 form-switch1.png"
      },
      {
        "id": "图4",
        "region": "用户指定图标",
        "transcript": "强化技能 enhanced-resonance.png"
      },
      {
        "id": "图5",
        "region": "用户指定图标",
        "transcript": "长按强化重击 enhanced-heavy.png"
      }
    ],
    "sequences": [
      {
        "id": "iuno-startup-sub",
        "phase": "startup",
        "kind": "basic",
        "form": "sub",
        "formLabel": "副C",
        "sourceIds": [
          "尤诺操作图",
          "图2",
          "图3",
          "图4",
          "图5"
        ],
        "entryConditions": [
          "intro"
        ],
        "exitConditions": [],
        "status": "verified",
        "groups": [
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "共鸣技能2",
                "action": "resonance",
                "variant": "resonance2",
                "holdMs": null
              },
              {
                "raw": "声骸",
                "action": "echo",
                "variant": null,
                "holdMs": null
              },
              {
                "raw": "跳跃切换形态1",
                "action": "resonance",
                "variant": "form-switch1",
                "holdMs": null,
                "input": "Space",
                "hint": "跳跃切换形态1"
              },
              {
                "raw": "普通大招",
                "action": "ultimate",
                "variant": null,
                "holdMs": null
              },
              {
                "raw": "强化共鸣技能",
                "action": "resonance",
                "variant": "enhanced-resonance",
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 3,
            "actions": [
              {
                "raw": "3A",
                "action": "normal",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "强化共鸣技能",
                "action": "resonance",
                "variant": "enhanced-resonance",
                "holdMs": null
              },
              {
                "raw": "长按强化重击",
                "action": "heavy",
                "variant": "enhanced-heavy",
                "holdMs": null,
                "input": "Mouse0",
                "hint": "长按强化重击"
              }
            ]
          }
        ]
      },
      {
        "id": "iuno-loop-sub",
        "phase": "loop",
        "kind": "basic",
        "form": "sub",
        "formLabel": "副C",
        "sourceIds": [
          "尤诺操作图",
          "图2",
          "图3",
          "图4",
          "图5"
        ],
        "entryConditions": [
          "intro"
        ],
        "exitConditions": [],
        "status": "verified",
        "groups": [
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "共鸣技能2",
                "action": "resonance",
                "variant": "resonance2",
                "holdMs": null
              },
              {
                "raw": "声骸",
                "action": "echo",
                "variant": null,
                "holdMs": null
              },
              {
                "raw": "跳跃切换形态1",
                "action": "resonance",
                "variant": "form-switch1",
                "holdMs": null,
                "input": "Space",
                "hint": "跳跃切换形态1"
              },
              {
                "raw": "普通大招",
                "action": "ultimate",
                "variant": null,
                "holdMs": null
              },
              {
                "raw": "强化共鸣技能",
                "action": "resonance",
                "variant": "enhanced-resonance",
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 3,
            "actions": [
              {
                "raw": "3A",
                "action": "normal",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "强化共鸣技能",
                "action": "resonance",
                "variant": "enhanced-resonance",
                "holdMs": null
              },
              {
                "raw": "长按强化重击",
                "action": "heavy",
                "variant": "enhanced-heavy",
                "holdMs": null,
                "input": "Mouse0",
                "hint": "长按强化重击"
              }
            ]
          }
        ]
      }
    ],
    "questions": [
      "仅录入副C手法。协奏、弦月资源、战斗形态与实际长按时间未经实测。"
    ]
  },
  galbrena: {
    "charId": "galbrena",
    "name": "嘉贝莉娜",
    "sources": [
      {
        "id": "嘉贝莉娜图1",
        "region": "操作流程",
        "transcript": "嘉贝莉娜①重击（打三枪）→队友→嘉贝莉娜②变奏入场→一直A→声骸→强化技能→大招→一直A"
      },
      {
        "id": "嘉贝莉娜补充",
        "region": "用户文字补充及更正",
        "transcript": "打三枪仅作单次重击备注；第一组3A为普通普攻，第二组5A用强化普攻图标。"
      }
    ],
    "sequences": [
      {
        "id": "galbrena-startup-default",
        "sourceIds": [
          "嘉贝莉娜图1",
          "嘉贝莉娜补充"
        ],
        "phase": "startup",
        "kind": "multi-visit",
        "placement": "lead-first",
        "entryConditions": [
          "switch"
        ],
        "exitConditions": [],
        "status": "verified",
        "visits": [
          {
            "entryConditions": [
              "switch"
            ],
            "groups": [
              {
                "optional": false,
                "repeat": 1,
                "actions": [
                  {
                    "raw": "重击（打三枪）",
                    "action": "heavy",
                    "variant": null,
                    "holdMs": null,
                    "input": "Mouse0",
                    "hint": "打三枪（一次重击输入）"
                  }
                ]
              }
            ]
          },
          {
            "entryConditions": [
              "intro"
            ],
            "groups": [
              {
                "optional": false,
                "repeat": 3,
                "actions": [
                  {
                    "raw": "3A",
                    "action": "normal",
                    "variant": null,
                    "holdMs": null
                  }
                ]
              },
              {
                "optional": false,
                "repeat": 1,
                "actions": [
                  {
                    "raw": "声骸",
                    "action": "echo",
                    "variant": null,
                    "holdMs": null
                  },
                  {
                    "raw": "强化共鸣技能",
                    "action": "resonance",
                    "variant": "enhanced-resonance",
                    "holdMs": null
                  },
                  {
                    "raw": "大招",
                    "action": "ultimate",
                    "variant": null,
                    "holdMs": null
                  }
                ]
              },
              {
                "optional": false,
                "repeat": 5,
                "actions": [
                  {
                    "raw": "5A",
                    "action": "normal",
                    "variant": "enhanced-normal",
                    "holdMs": null
                  }
                ]
              }
            ]
          }
        ]
      },
      {
        "id": "galbrena-loop-default",
        "sourceIds": [
          "嘉贝莉娜图1",
          "嘉贝莉娜补充"
        ],
        "phase": "loop",
        "kind": "multi-visit",
        "placement": "lead-first",
        "entryConditions": [
          "switch"
        ],
        "exitConditions": [],
        "status": "verified",
        "visits": [
          {
            "entryConditions": [
              "switch"
            ],
            "groups": [
              {
                "optional": false,
                "repeat": 1,
                "actions": [
                  {
                    "raw": "重击（打三枪）",
                    "action": "heavy",
                    "variant": null,
                    "holdMs": null,
                    "input": "Mouse0",
                    "hint": "打三枪（一次重击输入）"
                  }
                ]
              }
            ]
          },
          {
            "entryConditions": [
              "intro"
            ],
            "groups": [
              {
                "optional": false,
                "repeat": 3,
                "actions": [
                  {
                    "raw": "3A",
                    "action": "normal",
                    "variant": null,
                    "holdMs": null
                  }
                ]
              },
              {
                "optional": false,
                "repeat": 1,
                "actions": [
                  {
                    "raw": "声骸",
                    "action": "echo",
                    "variant": null,
                    "holdMs": null
                  },
                  {
                    "raw": "强化共鸣技能",
                    "action": "resonance",
                    "variant": "enhanced-resonance",
                    "holdMs": null
                  },
                  {
                    "raw": "大招",
                    "action": "ultimate",
                    "variant": null,
                    "holdMs": null
                  }
                ]
              },
              {
                "optional": false,
                "repeat": 5,
                "actions": [
                  {
                    "raw": "5A",
                    "action": "normal",
                    "variant": "enhanced-normal",
                    "holdMs": null
                  }
                ]
              }
            ]
          }
        ]
      }
    ],
    "questions": [
      "两次切入和强化动作所需的形态、资源与协奏条件尚未实战验证。"
    ]
  },
  qiuyuan: {
    "charId": "qiuyuan",
    "name": "\u4ec7\u8fdc",
    "sources": [
      {
        "id": "\u4ec7\u8fdc\u56fe1",
        "region": "\u64cd\u4f5c\u6d41\u7a0b",
        "transcript": "\u53d8\u594f\u5165\u573a\u2192\u957f\u6309\u6280\u80fd\u2192\u5927\u62db\u21922A\u2192\u58f0\u9ab8\u2192\u957f\u6309\u666e\u653b"
      },
      {
        "id": "\u4ec7\u8fdc\u8865\u5145",
        "region": "\u7528\u6237\u6587\u5b57\u53ca\u56fe\u6807\u786e\u8ba4",
        "transcript": "\u672b\u5c3e\u957f\u6309\u666e\u653b\u63093A\u5f55\u5165\uff1b\u6240\u6709\u5e73A\u7528\u56fe2\u7279\u6b8a\u666e\u653b\uff0c\u6280\u80fd\u7528\u56fe3\u5171\u9e23\u6280\u80fd1\u3002"
      }
    ],
    "sequences": [
      {
        "id": "qiuyuan-startup-default",
        "sourceIds": [
          "\u4ec7\u8fdc\u56fe1",
          "\u4ec7\u8fdc\u8865\u5145"
        ],
        "phase": "startup",
        "kind": "basic",
        "entryConditions": [
          "intro"
        ],
        "exitConditions": [],
        "status": "verified",
        "groups": [
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "\u957f\u6309\u6280\u80fd",
                "action": "resonance",
                "variant": null,
                "holdMs": null,
                "input": "KeyE",
                "hint": "\u957f\u6309\u6280\u80fd"
              },
              {
                "raw": "\u5927\u62db",
                "action": "ultimate",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 2,
            "actions": [
              {
                "raw": "2A",
                "action": "normal",
                "variant": "special-normal",
                "holdMs": null,
                "input": "Mouse0"
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "\u58f0\u9ab8",
                "action": "echo",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 3,
            "actions": [
              {
                "raw": "3A",
                "action": "normal",
                "variant": "special-normal",
                "holdMs": null,
                "input": "Mouse0"
              }
            ]
          }
        ]
      },
      {
        "id": "qiuyuan-loop-default",
        "sourceIds": [
          "\u4ec7\u8fdc\u56fe1",
          "\u4ec7\u8fdc\u8865\u5145"
        ],
        "phase": "loop",
        "kind": "basic",
        "entryConditions": [
          "intro"
        ],
        "exitConditions": [],
        "status": "verified",
        "groups": [
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "\u957f\u6309\u6280\u80fd",
                "action": "resonance",
                "variant": null,
                "holdMs": null,
                "input": "KeyE",
                "hint": "\u957f\u6309\u6280\u80fd"
              },
              {
                "raw": "\u5927\u62db",
                "action": "ultimate",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 2,
            "actions": [
              {
                "raw": "2A",
                "action": "normal",
                "variant": "special-normal",
                "holdMs": null,
                "input": "Mouse0"
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "\u58f0\u9ab8",
                "action": "echo",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 3,
            "actions": [
              {
                "raw": "3A",
                "action": "normal",
                "variant": "special-normal",
                "holdMs": null,
                "input": "Mouse0"
              }
            ]
          }
        ]
      }
    ],
    "questions": [
      "\u957f\u6309\u6280\u80fd\u65f6\u957f\u53ca\u5b9e\u6218\u8d44\u6e90\u3001\u534f\u594f\u6761\u4ef6\u5c1a\u672a\u9a8c\u8bc1\u3002"
    ]
  },
  chisa: {
    "charId": "chisa",
    "name": "\u5343\u54b2",
    "sources": [
      {
        "id": "\u5343\u54b2\u56fe1",
        "region": "\u542f\u52a8\u4e0e\u5faa\u73af",
        "transcript": "\u53d8\u594f\u5165\u573a \u2192 \u6280\u80fd \u2192 \u5927\u62db \u2192 3A \u2192 \u58f0\u9ab8 \u2192 \u70b9\u6309\u6280\u80fd \u2192 \u70b9\u6309\u666e\u653b"
      },
      {
        "id": "\u5343\u54b2\u8865\u51451",
        "region": "\u7528\u6237\u6587\u5b57\u53ca\u6307\u5b9a\u56fe\u6807",
        "transcript": "\u70b9\u6309\u666e\u653b\u4e3a3A\uff0c\u7b2c\u4e09A\u4e3a\u5f3a\u5316\u666e\u653b\u56fe\u6807\uff0c\u524d\u9762\u4e3a\u666e\u653b1\u56fe\u6807"
      }
    ],
    "sequences": [
      {
        "id": "chisa-startup-default",
        "sourceIds": [
          "\u5343\u54b2\u56fe1",
          "\u5343\u54b2\u8865\u51451"
        ],
        "phase": "startup",
        "kind": "basic",
        "entryConditions": [
          "intro"
        ],
        "exitConditions": [],
        "status": "verified",
        "groups": [
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "\u6280\u80fd",
                "action": "resonance",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "\u5927\u62db",
                "action": "ultimate",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 3,
            "actions": [
              {
                "raw": "3A",
                "action": "normal",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "\u58f0\u9ab8",
                "action": "echo",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "\u70b9\u6309\u6280\u80fd",
                "action": "resonance",
                "variant": null,
                "holdMs": null,
                "hint": "\u70b9\u6309\u6280\u80fd"
              }
            ]
          },
          {
            "optional": false,
            "repeat": 2,
            "actions": [
              {
                "raw": "\u70b9\u6309\u666e\u653b\u524d\u4e24\u6b21",
                "action": "normal",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "\u70b9\u6309\u666e\u653b\u7b2c\u4e09\u6b21",
                "action": "normal",
                "variant": "enhanced-normal",
                "holdMs": null
              }
            ]
          }
        ]
      },
      {
        "id": "chisa-loop-default",
        "sourceIds": [
          "\u5343\u54b2\u56fe1",
          "\u5343\u54b2\u8865\u51451"
        ],
        "phase": "loop",
        "kind": "basic",
        "entryConditions": [
          "intro"
        ],
        "exitConditions": [],
        "status": "verified",
        "groups": [
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "\u6280\u80fd",
                "action": "resonance",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "\u5927\u62db",
                "action": "ultimate",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 3,
            "actions": [
              {
                "raw": "3A",
                "action": "normal",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "\u58f0\u9ab8",
                "action": "echo",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "\u70b9\u6309\u6280\u80fd",
                "action": "resonance",
                "variant": null,
                "holdMs": null,
                "hint": "\u70b9\u6309\u6280\u80fd"
              }
            ]
          },
          {
            "optional": false,
            "repeat": 2,
            "actions": [
              {
                "raw": "\u70b9\u6309\u666e\u653b\u524d\u4e24\u6b21",
                "action": "normal",
                "variant": null,
                "holdMs": null
              }
            ]
          },
          {
            "optional": false,
            "repeat": 1,
            "actions": [
              {
                "raw": "\u70b9\u6309\u666e\u653b\u7b2c\u4e09\u6b21",
                "action": "normal",
                "variant": "enhanced-normal",
                "holdMs": null
              }
            ]
          }
        ]
      }
    ],
    "questions": [
      "\u5b9e\u9645\u8d44\u6e90\u4e0e\u534f\u594f\u6761\u4ef6\u5c1a\u672a\u5b9e\u6218\u9a8c\u8bc1\u3002"
    ]
  },
};
