'use strict'

const INTERFACE_SCALES = Object.freeze([1, 1.25, 1.5])
const FULL_SHELL_HEIGHT = 900
const SHORT_SHELL_HEIGHT = 744
const GENERATED_EXPIRY_COLOR = Object.freeze({
  kind: 'computed-style',
  selector: '.generatedWalletExpiryNotice',
  property: 'color',
  value: 'rgb(208, 214, 206)'
})
const ACTIVITY_DETAIL_CARD_ALIGNMENT = Object.freeze([
  { kind: 'full-width', selector: '.activityDetailHeader', container: '.activityDetail' },
  { kind: 'full-width', selector: '.activityDetailSection', container: '.activityDetail' }
])
const WALLET_VIEW_CHROME = Object.freeze([
  {
    kind: 'computed-style',
    selector: '.accountView',
    property: 'top',
    value: '0px'
  },
  {
    kind: 'computed-style',
    selector: '.accountViewMenu',
    property: 'top',
    value: '0px'
  },
  {
    kind: 'computed-style',
    selector: '.accountViewMenu',
    property: 'height',
    value: '64px'
  }
])
const FOCUSED_WINDOW_SURFACE = Object.freeze([
  {
    kind: 'computed-style',
    selector: '#panel',
    property: 'backgroundColor',
    value: 'rgb(7, 9, 7)'
  },
  {
    kind: 'computed-style',
    selector: '#panel',
    property: 'backgroundImage',
    value: 'none'
  },
  {
    kind: 'computed-style',
    selector: '.accountViewMenu',
    property: 'backgroundColor',
    value: 'rgba(0, 0, 0, 0)'
  }
])

const REQUEST_REVIEW_STATES = new Set([
  'account-access-review',
  'add-chain-review',
  'add-token-review',
  'revocation-monitor',
  'revocation-review',
  'signature-message-review',
  'signature-permit-review',
  'signature-typed-data-review',
  'transaction-confirmed',
  'transaction-confirming',
  'transaction-deployment',
  'transaction-deployment-confirmed',
  'transaction-funding-unavailable',
  'transaction-lookalike',
  'transaction-responsive',
  'transaction-safety-unavailable',
  'transaction-signing-queue-review',
  'transaction-submitted',
  'transaction-unconfirmed',
  'wallet-calls-adjustment',
  'wallet-calls-funding',
  'wallet-calls-review'
])

const enforceRequestReviewChrome = (scenario) => {
  if (scenario.renderer !== 'tray' || !REQUEST_REVIEW_STATES.has(scenario.state)) return scenario
  return {
    ...scenario,
    requiredControls:
      scenario.state === 'revocation-monitor'
        ? scenario.requiredControls
        : [...new Set(['Back', ...(scenario.requiredControls || [])])],
    layoutExpectations: [
      ...WALLET_VIEW_CHROME,
      ...FOCUSED_WINDOW_SURFACE,
      ...(scenario.layoutExpectations || [])
    ]
  }
}

const RPC_WARNING_SCENARIOS = Object.freeze([
  {
    variant: 'gas-estimate',
    title: 'estimated to fail',
    message: 'execution reverted: ERC20 transfer amount exceeds balance',
    confirmLabel: 'Proceed'
  },
  {
    variant: 'revert',
    title: 'RPC reports a revert',
    message: 'Your configured RPC reports that this transaction will revert.',
    confirmLabel: 'Sign anyway'
  },
  {
    variant: 'execution-failed',
    title: 'Execution Check Failed',
    message: 'Wren could not determine whether this transaction will execute successfully.',
    confirmLabel: 'Sign anyway'
  },
  {
    variant: 'execution-unavailable',
    title: 'Execution Check Unavailable',
    message: 'Your configured RPC does not provide a usable transaction execution check.',
    confirmLabel: 'Sign anyway'
  },
  {
    variant: 'broad-token-approval',
    title: 'Broad Token Approval',
    message: 'Your RPC reports broad access.',
    confirmLabel: 'Accept token access'
  },
  {
    variant: 'existing-token-allowance',
    title: 'Existing Token Allowance',
    message: 'Your configured RPC reports a different nonzero allowance for this owner and spender.',
    confirmLabel: 'Change Anyway'
  },
  {
    variant: 'delegated-account',
    title: 'Delegated Account',
    message: 'This account delegates execution to',
    confirmLabel: 'Sign With Delegated Account'
  },
  {
    variant: 'proxy-implementation',
    title: 'Proxy Implementation Change',
    message: 'Your configured RPC reports that 1 ERC-1967 proxy implementation slot will be different',
    confirmLabel: 'Proceed Anyway'
  }
])

const generatedWalletPresentationAction = () => ({
  type: 'sequence',
  delayMs: 900,
  steps: [
    { type: 'inputLabel', label: 'Create password', value: 'correct horse battery staple' },
    { type: 'clickText', text: 'Continue' },
    { type: 'inputLabel', label: 'Confirm password', value: 'correct horse battery staple' },
    { type: 'clickText', text: 'Create' }
  ]
})

const generatedWalletVerificationAction = (kind) => ({
  type: 'sequence',
  delayMs: 650,
  steps: [
    ...generatedWalletPresentationAction().steps,
    ...(kind === 'private-key' ? [{ type: 'clickText', text: 'Show private key' }] : []),
    { type: 'clickText', text: kind === 'phrase' ? "I've written it down" : "I've saved my key" }
  ]
})

const COMPACT_TARGET_EXCEPTIONS = Object.freeze([
  {
    selector: '.wrenControlChrome',
    minimum: 24,
    reason: 'Native window chrome is a compact desktop-only control.'
  },
  {
    selector: '.wrenControlCompact',
    minimum: 32,
    reason: 'Explicit compact controls are secondary actions inside dense ledgers.'
  },
  {
    selector: '.wrenControlIcon',
    minimum: 38,
    reason: 'Icon-only shell utilities use the established compact optical target.'
  },
  {
    selector: '.wrenShellNav',
    minimum: 38,
    reason: 'Paired shell navigation controls use the established compact optical target.'
  },
  {
    selector: '.accountSwitcherTrigger',
    minimum: 40,
    reason: 'The persistent desktop account switcher uses the established compact shell-row target.'
  },
  {
    selector: '.requestFeatureButton',
    minimum: 38,
    reason: 'Control-center support links are a compact tertiary utility row.'
  }
])

const transactionLookalikeScenario = (geometry, scale, logicalHeight) => ({
  id: `tray-transaction-lookalike-${geometry}-${scale}`,
  renderer: 'tray',
  state: 'transaction-lookalike',
  scale,
  logicalWidth: 620,
  logicalHeight,
  ready: '.requestApproveTransaction .requestSign:not(:disabled)',
  requiredControls: ['Copy transaction recipient address', 'Decline', 'Sign transaction'],
  requiredText: [
    'Possible address poisoning.',
    'Highlighted characters match a destination you used before. Verify the full address.'
  ],
  layoutExpectations: [
    {
      kind: 'computed-style',
      selector: '.clusterAddressLookalikeText, .clusterAddressLookalikeMatch',
      property: 'paddingRight',
      value: '0px'
    },
    ...(geometry === 'short' ? [{ kind: 'viewport-bottom', selector: '.signingDecisionShelf' }] : [])
  ]
})

const transactionDeploymentScenario = (geometry, scale, logicalHeight) => ({
  id: `tray-transaction-deployment-${geometry}-${scale}`,
  renderer: 'tray',
  state: 'transaction-deployment',
  scale,
  logicalWidth: 620,
  logicalHeight,
  ready: '.requestApproveTransaction .requestSign:not(:disabled)',
  action: { type: 'clickText', text: 'Advanced details' },
  requiredControls: [
    'View transaction data',
    'Copy signing account address',
    'Copy deployment initcode hash',
    'Copy provisional deployment address',
    'Adjust',
    'Decrease nonce',
    'Increase nonce',
    'Decline',
    'Sign transaction'
  ],
  requiredText: [
    'Deploy contract',
    'Wren Deploy',
    'Deployment details',
    'Contract code',
    '4 bytes',
    'Provisional address',
    'may change before signing'
  ],
  layoutExpectations:
    geometry === 'short' ? [{ kind: 'viewport-bottom', selector: '.signingDecisionShelf' }] : []
})

const joinedCanvasScenarios = () => [
  ...INTERFACE_SCALES.flatMap((scale) =>
    [
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ].flatMap(([geometry, logicalHeight]) => [
      {
        id: `tray-account-drawer-${geometry}-right-${scale}`,
        renderer: 'tray',
        state: 'account-drawer',
        glideSide: 'right',
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: '.accountChooserPanel',
        requiredText: ['Primary account', 'Hardware account', 'Watch account', 'Add account'],
        layoutExpectations: [
          { kind: 'size', selector: '.accountSwitcherTrigger', height: 44 },
          {
            kind: 'computed-style',
            selector: '.accountChooserPanel .accountDrawerScroll',
            property: 'backgroundColor',
            value: 'rgba(10, 15, 12, 0.38)'
          },
          { kind: 'size', selector: '.accountChooserPanel .accountDrawerItem', height: 54 }
        ]
      },
      {
        id: `tray-account-drawer-${geometry}-left-${scale}`,
        renderer: 'tray',
        state: 'account-drawer',
        glideSide: 'left',
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: '.accountChooserPanel',
        requiredText: ['Primary account', 'Hardware account', 'Watch account', 'Add account'],
        layoutExpectations: [
          { kind: 'size', selector: '.accountSwitcherTrigger', height: 44 },
          {
            kind: 'computed-style',
            selector: '.accountChooserPanel .accountDrawerScroll',
            property: 'backgroundColor',
            value: 'rgba(10, 15, 12, 0.38)'
          },
          { kind: 'size', selector: '.accountChooserPanel .accountDrawerItem', height: 54 }
        ]
      },
      {
        id: `dash-control-center-${geometry}-left-${scale}`,
        renderer: 'dash',
        state: 'control-center',
        glideSide: 'left',
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: '.dashControlNavigation',
        layoutExpectations: [{ kind: 'size', selector: '.commandHomeMark', width: 26, height: 26 }]
      },
      {
        id: `tray-account-home-${geometry}-left-${scale}`,
        renderer: 'tray',
        state: 'account-home',
        glideSide: 'left',
        workspaceOpen: true,
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: 'body.workspace-open .chainMonitorPreview',
        requiredControls: [
          'Previous network from Ethereum',
          'Next network from Ethereum',
          'View Ethereum account on block explorer',
          'Show gas details for Ethereum'
        ],
        requiredText: ['Ethereum', '2', 'gwei', 'Details']
      },
      {
        id: `tray-account-home-${geometry}-right-${scale}`,
        renderer: 'tray',
        state: 'account-home',
        glideSide: 'right',
        workspaceOpen: true,
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: 'body.workspace-open .chainMonitorPreview',
        requiredControls: [
          'Previous network from Ethereum',
          'Next network from Ethereum',
          'View Ethereum account on block explorer',
          'Show gas details for Ethereum'
        ],
        requiredText: ['Ethereum', '2', 'gwei', 'Details']
      }
    ])
  )
]

const accountAccessReviewScenarios = () =>
  [
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].map(([geometry, logicalHeight]) => ({
    id: `tray-account-access-review-${geometry}-1`,
    renderer: 'tray',
    state: 'account-access-review',
    scale: 1,
    logicalWidth: 620,
    logicalHeight,
    ready: '.requestApproveCompact .requestSign:not(:disabled)',
    requiredControls: ['Decline', 'Allow access'],
    requiredText: ['Only this account'],
    layoutExpectations: [
      { kind: 'size', selector: '.requestApproveCompact .requestDecline', width: 104, height: 44 },
      { kind: 'size', selector: '.requestApproveCompact .requestSign', width: 128, height: 44 },
      {
        kind: 'computed-style',
        selector: '.lightweightRequestFact',
        property: 'borderTopWidth',
        value: '0px'
      },
      { kind: 'viewport-bottom', selector: '.requestApproveCompact' }
    ]
  }))

const updateDialogScenarios = () =>
  INTERFACE_SCALES.flatMap((scale) =>
    [
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ].flatMap(([geometry, logicalHeight]) => [
      {
        id: `tray-update-available-${geometry}-${scale}`,
        renderer: 'tray',
        state: 'update-available',
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: '.updateDialog',
        expectedInitialFocus: 'Get update',
        requiredControls: ['Get update', 'Later', 'Skip this version'],
        requiredText: ['Update available', 'Wren 0.1.3']
      },
      {
        id: `tray-update-ready-${geometry}-${scale}`,
        renderer: 'tray',
        state: 'update-ready',
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: '.updateDialog',
        expectedInitialFocus: 'Restart and install',
        requiredControls: ['Restart and install', 'Later'],
        requiredText: ['Update ready', 'Wren 0.1.3']
      }
    ])
  )

const sendComposerScenarios = () =>
  INTERFACE_SCALES.flatMap((scale) =>
    [
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ].flatMap(([geometry, logicalHeight]) => [
      {
        id: `dash-send-composer-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'send-composer',
        scale,
        logicalWidth: 620,
        logicalHeight,
        action: {
          type: 'sequence',
          delayMs: 300,
          steps: [
            { type: 'inputLabel', label: 'To', value: '0x2222222222222222222222222222222222222222' },
            { type: 'inputLabel', label: 'Amount', value: '0.25' }
          ]
        },
        ready: '.sendComposer',
        requiredControls: ['Send', 'Sweep assets', 'Choose an asset', 'Choose recipient', 'Review send'],
        requiredText: ['NETWORK FEE', 'Calculated during review', 'Available: 1.25 ETH'],
        layoutExpectations: [
          {
            kind: 'computed-style',
            selector: '.sendModeSwitch',
            property: 'borderTopWidth',
            minimum: 0.5,
            maximum: 1
          },
          {
            kind: 'computed-style',
            selector: '.sendModeSwitch',
            property: 'columnGap',
            value: '4px'
          },
          {
            kind: 'computed-style',
            selector: '.sendInputWrap',
            property: 'borderTopWidth',
            minimum: 0.5,
            maximum: 1
          },
          {
            kind: 'computed-style',
            selector: '.sendInputWrap',
            property: 'paddingLeft',
            value: '12px'
          },
          {
            kind: 'computed-style',
            selector: '.sendRecipientInput',
            property: 'fontWeight',
            value: '200'
          },
          {
            kind: 'computed-style',
            selector: '.sendAmountInput',
            property: 'fontWeight',
            value: '200'
          }
        ]
      },
      {
        id: `dash-send-asset-picker-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'send-asset-picker',
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: '.sendAssetList',
        expectedInitialFocus: 'Search assets',
        requiredControls: ['Select ETH', 'Select USDC'],
        requiredText: ['Ethereum', 'Optimism Mainnet', 'Ether', 'USD Coin'],
        layoutExpectations: [
          { kind: 'size', selector: '.sendPickerSearch > svg', width: 15, height: 15 },
          { kind: 'size', selector: '.sendAssetOption .assetMarkChain', width: 12, height: 12 },
          {
            kind: 'computed-style',
            selector: '.sendAssetOption .assetMarkGlyph',
            property: 'borderTopColor',
            value: 'rgba(0, 0, 0, 0)'
          },
          {
            kind: 'computed-style',
            selector: '.sendAssetOption .assetMarkGlyph',
            property: 'backgroundColor',
            value: 'rgba(0, 0, 0, 0)'
          }
        ]
      },
      {
        id: `dash-send-sweep-selection-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'send-sweep-selection',
        scale,
        logicalWidth: 620,
        logicalHeight,
        action: {
          type: 'sequence',
          steps: [
            { type: 'clickText', text: 'Sweep assets' },
            { type: 'selectLabel', label: 'Network', value: '10' },
            { type: 'clickCheckboxText', text: 'USDC' }
          ]
        },
        ready: '.sendSweepAssetSelected',
        requiredControls: ['Send', 'Sweep assets'],
        requiredText: ['Select positive balances', '1 selected · 16 per sweep', 'Transfers run separately.'],
        layoutExpectations: [
          {
            kind: 'computed-style',
            selector: '.sendModeSwitch',
            property: 'columnGap',
            value: '4px'
          },
          {
            kind: 'computed-style',
            selector: '.sendInputWrap',
            property: 'borderTopWidth',
            minimum: 0.5,
            maximum: 1
          },
          {
            kind: 'computed-style',
            selector: '.sendInputWrap',
            property: 'paddingLeft',
            value: '12px'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepAssetSelected',
            property: 'boxShadow',
            value: 'none'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepHeader',
            property: 'display',
            value: 'flex'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepHeader',
            property: 'alignItems',
            value: 'center'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepHeader',
            property: 'paddingTop',
            value: '10px'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepHeader',
            property: 'paddingBottom',
            value: '10px'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepHeaderActions',
            property: 'alignItems',
            value: 'center'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepSelectAll',
            property: 'alignItems',
            value: 'center'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepHeaderCopy strong',
            property: 'fontWeight',
            value: '500'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepSelectAll',
            property: 'fontWeight',
            value: '550'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepSelectAll',
            property: 'lineHeight',
            value: '18px'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepAssetIdentity strong',
            property: 'fontWeight',
            value: '400'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepAssetIdentity code',
            property: 'fontWeight',
            value: '200'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepAssetBalance',
            property: 'fontWeight',
            value: '200'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepAssetBalance',
            property: 'alignSelf',
            value: 'baseline'
          },
          {
            kind: 'computed-style',
            selector: '.sendSweepAssetBalance',
            property: 'textAlign',
            value: 'right'
          }
        ]
      }
    ])
  )

const SEND_LIFECYCLE_CASES = [
  {
    variant: 'queued',
    geometry: 'full',
    logicalHeight: FULL_SHELL_HEIGHT,
    scale: 1,
    heading: 'Awaiting your review',
    requiredControls: ['Close']
  },
  {
    variant: 'submitted',
    geometry: 'short',
    logicalHeight: SHORT_SHELL_HEIGHT,
    scale: 1,
    status: 'verifying',
    heading: 'Transaction submitted',
    requiredControls: ['Close']
  },
  {
    variant: 'unconfirmed',
    geometry: 'full',
    logicalHeight: FULL_SHELL_HEIGHT,
    scale: 1.25,
    status: 'verifying',
    submission: { status: 'unconfirmed' },
    heading: 'Broadcast unconfirmed',
    requiredControls: ['Close']
  },
  {
    variant: 'declined',
    geometry: 'short',
    logicalHeight: SHORT_SHELL_HEIGHT,
    scale: 1.25,
    status: 'declined',
    heading: 'Transaction declined',
    requiredControls: ['Try again', 'Close']
  },
  {
    variant: 'failed',
    geometry: 'short',
    logicalHeight: SHORT_SHELL_HEIGHT,
    scale: 1.5,
    status: 'error',
    notice: 'The configured RPC could not confirm the request.',
    heading: 'Transaction failed',
    requiredControls: ['Try again', 'Close']
  }
]

const sendLifecycleScenarios = () =>
  SEND_LIFECYCLE_CASES.map(
    ({ variant, geometry, logicalHeight, scale, status, submission, notice, heading, requiredControls }) => {
      const steps = [
        {
          type: 'inputLabel',
          label: 'Recipient',
          value: '0x2222222222222222222222222222222222222222'
        },
        { type: 'inputLabel', label: 'Amount', value: '0.25' },
        { type: 'clickText', text: 'Review send' }
      ]
      if (status) {
        steps.push({
          type: 'setRequestStatus',
          account: '0x9A91D79cB7d27d71E109F4DFD177475E1D35dD02',
          requestId: 'qualification-send-request',
          status,
          ...(submission ? { submission } : {}),
          ...(notice ? { notice } : {})
        })
      }
      return {
        id: `dash-send-lifecycle-${variant}-${geometry}-${scale}`,
        renderer: 'dash',
        state: `send-lifecycle-${variant}`,
        variant,
        scale,
        logicalWidth: 620,
        logicalHeight,
        action: { type: 'sequence', delayMs: 300, steps },
        ready: '.sendRequestState',
        expectedInitialFocus: heading,
        requiredControls,
        requiredText: [heading],
        layoutExpectations: [{ kind: 'scroll-fits', selector: '.dashMainScroll' }]
      }
    }
  )

const reviewScenarios = () => [
  ...joinedCanvasScenarios(),
  ...updateDialogScenarios(),
  ...sendComposerScenarios().filter(({ state }) => state !== 'send-asset-picker'),
  ...sendLifecycleScenarios(),
  {
    id: 'tray-revocation-fee-editor-full-1',
    renderer: 'tray',
    state: 'revocation-review',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: { type: 'clickText', text: 'Adjust' },
    ready: '.txAdjustFeeInline input.txFeeOverlayInput',
    requiredControls: ['Cancel', 'Revoke delegation', 'Adjust'],
    requiredText: ['Advanced fee limits', 'Base fee', 'Priority fee', 'Gas limit']
  },
  ...['transaction', 'permit'].flatMap((kind) =>
    [
      ['full', FULL_SHELL_HEIGHT, 1],
      ['short', SHORT_SHELL_HEIGHT, 1],
      ['short', SHORT_SHELL_HEIGHT, 1.5]
    ].map(([height, logicalHeight, scale]) => ({
      id: `tray-${kind}-use-balance-${height}-${scale}`,
      renderer: 'tray',
      state: kind === 'permit' ? 'signature-permit-amount-editor' : 'transaction-responsive',
      ...(kind === 'transaction' ? { variant: 'approval', adjustApproval: true } : {}),
      scale,
      logicalWidth: 620,
      logicalHeight,
      action: { type: 'clickText', text: 'Use balance' },
      ready: 'input[aria-label="Custom amount"]',
      requiredControls: ['Back', 'Use balance', 'Requested', 'Unlimited', 'Custom'],
      requiredText: ['Your balance', 'Custom limit'],
      layoutExpectations: [
        { kind: 'input-value', selector: 'input[aria-label="Custom amount"]', value: '123.456789' }
      ]
    }))
  ),
  {
    id: 'tray-permit-amount-editor-full-1',
    renderer: 'tray',
    state: 'signature-permit-amount-editor',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: { type: 'clickText', text: 'Custom' },
    ready: '.wrenTokenApprovalEditor input[aria-label="Custom amount"]',
    requiredControls: ['Back', 'Requested', 'Unlimited', 'Custom'],
    requiredText: ['Token approval', 'Spending limit', 'Custom limit'],
    layoutExpectations: [
      {
        kind: 'computed-style',
        selector: '.wrenTokenApprovalContext',
        property: 'borderTopWidth',
        value: '0px'
      },
      {
        kind: 'computed-style',
        selector: '.wrenTokenApprovalContext > div',
        property: 'borderTopWidth',
        value: '0px'
      }
    ]
  },
  {
    id: 'tray-permit-amount-invalid-full-1',
    renderer: 'tray',
    state: 'signature-permit-amount-editor',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: {
      type: 'sequence',
      delayMs: 250,
      steps: [
        { type: 'clickText', text: 'Custom' },
        { type: 'inputLabel', label: 'Custom amount', value: 'invalid' }
      ]
    },
    ready: '.wrenTokenApprovalStatusDanger',
    requiredText: ['Token approval', 'Custom limit', 'Invalid amount']
  },
  {
    id: 'tray-permit-amount-interactions-full-1',
    renderer: 'tray',
    state: 'signature-permit-amount-editor',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: {
      type: 'sequence',
      delayMs: 150,
      steps: [
        { type: 'clickText', text: 'Unlimited' },
        { type: 'clickText', text: 'Requested' },
        { type: 'clickText', text: 'Custom' },
        { type: 'inputLabel', label: 'Custom amount', value: '42' },
        { type: 'clickText', text: 'Update' }
      ]
    },
    ready: '.wrenTokenApprovalStatusSuccess',
    requiredControls: ['Back', 'Requested', 'Unlimited', 'Custom'],
    requiredText: ['Token approval', 'Custom limit', 'USDC'],
    layoutExpectations: [
      {
        kind: 'input-value',
        selector: 'input[aria-label="Custom amount"]',
        value: '42'
      }
    ]
  },
  ...[
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].map(([geometry, logicalHeight]) => ({
    id: `tray-wallet-calls-review-${geometry}-1`,
    renderer: 'tray',
    state: 'wallet-calls-review',
    scale: 1,
    logicalWidth: 620,
    logicalHeight,
    ready: '.walletCallsReview',
    requiredControls: ['Adjust', 'Decline', 'Submit batch'],
    requiredText: ['1 transaction', 'Sequential execution', 'Maximum network fees', 'Signing with'],
    layoutExpectations: [...WALLET_VIEW_CHROME, ...FOCUSED_WINDOW_SURFACE]
  })),
  {
    id: 'tray-wallet-calls-adjustment-full-1',
    renderer: 'tray',
    state: 'wallet-calls-adjustment',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.walletCallsAdjust input[aria-label="Starting nonce"]',
    requiredControls: ['Cancel', 'Apply changes'],
    requiredText: ['Call batch', 'Batch settings', 'Nonce', 'Gas limit', 'Max fee', 'Priority fee'],
    layoutExpectations: [
      {
        kind: 'aligned-top',
        selector: '.walletCallsAdjustNonce > span',
        with: '.walletCallsAdjustTotal > span'
      }
    ]
  },
  {
    id: 'tray-account-settings-expanded-full-1',
    renderer: 'tray',
    state: 'account-settings-expanded',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.expandedModule input[aria-label="Account name"]',
    requiredText: ['Settings', 'Account', 'Account name', 'Address']
  },
  ...INTERFACE_SCALES.flatMap((scale) =>
    [
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ].map(([geometry, logicalHeight]) => ({
      id: `tray-transaction-deployment-confirmed-${geometry}-${scale}`,
      renderer: 'tray',
      state: 'transaction-deployment-confirmed',
      scale,
      logicalWidth: 620,
      logicalHeight,
      ready: '.txLifecycle-success',
      layoutExpectations: [
        { kind: 'viewport-bottom', selector: '.requestNoticeTransactionDeploymentStatus' }
      ],
      requiredControls: ['Copy hash', 'Open explorer', 'Verify source'],
      requiredText: ['Confirmed', 'Tx hash', 'Confirmations', '13']
    }))
  ),
  ...[
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].map(([geometry, logicalHeight]) => ({
    id: `dash-contract-verification-history-${geometry}-1`,
    renderer: 'dash',
    state: 'contract-verification',
    variant: 'history',
    scale: 1,
    logicalWidth: 620,
    logicalHeight,
    ...(geometry === 'full'
      ? {
          action: {
            type: 'hoverText',
            text: '0x66666666…66666666 on Optimism Mainnet — Community RPC, published. Open verification.'
          }
        }
      : {}),
    ready: '.contractVerificationRecentRow',
    captureScroll: 'target',
    captureScrollSelector: '.contractVerificationRecent',
    requiredControls: ['Network', 'Contract address', 'Choose artifact'],
    requiredText: ['RECENT VERIFICATIONS', 'Optimism', 'Published'],
    layoutExpectations: [
      {
        kind: 'full-width',
        selector: '.contractVerificationRecentRow',
        container: '.contractVerificationRecent',
        inset: 0
      },
      {
        kind: 'aligned-left',
        selector: '.contractVerificationRecentIdentity',
        with: '#contract-verification-recent-title',
        tolerance: 1
      },
      {
        kind: 'edge-clearance',
        selector: '.contractVerificationRecentRow',
        container: '.contractsPanel',
        inset: 2
      },
      { kind: 'text-unclipped', selector: '.contractVerificationRecentIdentity' },
      { kind: 'text-unclipped', selector: '.contractVerificationRecentMeta' }
    ]
  })),
  ...INTERFACE_SCALES.flatMap((scale) =>
    ['unlocked', 'locked'].flatMap((variant) =>
      [
        ['full', FULL_SHELL_HEIGHT],
        ['short', SHORT_SHELL_HEIGHT]
      ].map(([geometry, logicalHeight]) => ({
        id: `dash-earn-yvusd-${variant}-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'earn-yvusd',
        variant,
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: '.earnDetails',
        requiredControls:
          variant === 'locked'
            ? ['Flexible', 'Locked', 'Deposit', 'Start locked cooldown']
            : ['Flexible', 'Locked', 'Deposit', 'Withdraw'],
        requiredText: ['yvUSD', 'Est. APY', 'VAULT TVL', 'Withdrawal terms']
      }))
    )
  ),
  ...[
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].map(([geometry, logicalHeight]) => ({
    id: `dash-earn-loading-${geometry}-1`,
    renderer: 'dash',
    state: 'earn-loading',
    scale: 1,
    logicalWidth: 620,
    logicalHeight,
    ready: '.earnPositionsLoading',
    deferInvokes: ['yearn:getCatalog', 'yearn:getPositions', 'yearn:getWorkflows'],
    requiredControls: ['View yvUSD on Ethereum'],
    requiredText: [
      'Earn',
      'Loading current Yearn metrics…',
      'Loading account positions…',
      'Ethereum',
      'yvUSD'
    ],
    layoutExpectations: [
      {
        kind: geometry === 'full' ? 'scroll-fits' : 'scroll-overflows',
        selector: '.dashMainScroll'
      }
    ]
  })),
  {
    id: 'dash-earn-list-full-1',
    renderer: 'dash',
    state: 'earn-list',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.earnPositionList',
    requiredControls: ['Refresh', 'Manage yvUSD position', 'View yvUSD on Ethereum'],
    requiredText: ['Earn', 'Your positions', '1.5 USDC', '7%', 'LOCKED · EST. APY', '$1.5M TVL']
  },
  {
    id: 'dash-earn-positions-only-short-1',
    renderer: 'dash',
    state: 'earn-list',
    externalServices: { enabled: true, choices: { earn: false } },
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.earnPositionList',
    requiredControls: ['Manage yvUSD position', 'Refresh positions'],
    requiredText: ['Earn vault data is off.', 'Your positions', '1.5 USDC'],
    layoutExpectations: [{ kind: 'hidden', selector: '.earnTabs, .earnVaultMetrics' }]
  },
  {
    id: 'dash-earn-ybold-unstaked-exit-short-1',
    renderer: 'dash',
    state: 'earn-extended',
    product: 'ybold',
    unstakedPosition: true,
    externalServices: { enabled: true, choices: { earn: false } },
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    action: {
      type: 'sequence',
      steps: [
        { type: 'clickText', text: 'Manage Staked yBOLD position' },
        { type: 'clickText', text: 'Withdraw' },
        { type: 'clickText', text: 'Max' }
      ]
    },
    ready: '.earnActionForm',
    requiredControls: ['Review Withdraw'],
    requiredText: ['Amount in BOLD', 'Loss tolerance: 0%'],
    layoutExpectations: [{ kind: 'viewport-bottom', selector: '.earnDetailActionShelf' }]
  },
  {
    id: 'tray-account-home-prices-off-short-1',
    renderer: 'tray',
    state: 'account-ledger',
    balanceArtwork: true,
    requestsAbsent: true,
    externalServices: { enabled: false, choices: {} },
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.accountPortfolioActions',
    requiredControls: ['Send', 'Receive'],
    requiredText: ['BALANCES', 'Ethereum'],
    layoutExpectations: [{ kind: 'hidden', selector: '.accountPortfolioValue, .signerBalancePrice' }]
  },
  {
    id: 'dash-earn-privacy-short-1',
    renderer: 'dash',
    state: 'earn-privacy',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.earnPositionList',
    requiredControls: ['Manage yvUSD position', 'View yvUSD on Ethereum'],
    requiredText: [
      'Your positions',
      '•••• USDC',
      '•••• USDC available',
      '7%',
      'LOCKED · EST. APY',
      '$1.5M TVL'
    ]
  },
  ...[
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].map(([geometry, logicalHeight]) => ({
    id: `dash-inspector-form-${geometry}-1`,
    renderer: 'dash',
    state: 'inspector',
    scale: 1,
    logicalWidth: 620,
    logicalHeight,
    ready: '.inspectorInputPanel',
    layoutExpectations: [{ kind: 'scroll-fits', selector: '.dashMainScroll' }],
    requiredControls: ['Transaction', 'Calldata', 'EIP-712', 'JSON-RPC'],
    requiredText: ['Inspector', 'Read-only', 'Uses your configured RPC']
  })),
  ...INTERFACE_SCALES.flatMap((scale) =>
    [
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ].map(([geometry, logicalHeight]) => ({
      id: `dash-contract-verification-form-${geometry}-${scale}`,
      renderer: 'dash',
      state: 'contract-verification',
      scale,
      logicalWidth: 620,
      logicalHeight,
      ready: '.contractVerificationForm',
      layoutExpectations: [
        {
          kind: 'computed-style',
          selector: '.contracts, .contractVerification',
          property: 'overflowY',
          value: 'visible'
        },
        {
          kind: 'edge-clearance',
          selector: '.contractVerification .wrenInput',
          container: '.contractsPanel',
          inset: 2
        },
        ...(geometry === 'full' ? [{ kind: 'scroll-fits', selector: '.dashMainScroll' }] : [])
      ],
      requiredControls: ['Network', 'Contract address', 'Choose artifact'],
      requiredText: [
        'Contracts',
        'Verify source',
        'Solidity / Vyper standard JSON · Foundry / Hardhat build-info'
      ]
    }))
  ),
  ...INTERFACE_SCALES.flatMap((scale) =>
    [
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ].map(([geometry, logicalHeight]) => ({
      id: `dash-contract-verification-evidence-${geometry}-${scale}`,
      renderer: 'dash',
      state: 'contract-verification',
      scale,
      logicalWidth: 620,
      logicalHeight,
      action: {
        type: 'sequence',
        steps: [
          { type: 'selectLabel', label: 'Network', value: '10' },
          {
            type: 'inputLabel',
            label: 'Contract address',
            value: '0x6666666666666666666666666666666666666666'
          },
          { type: 'clickText', text: 'Choose artifact' },
          { type: 'clickText', text: 'Check source' },
          { type: 'clickCheckboxText', text: 'possible forwarding' }
        ]
      },
      ready: '.contractVerificationPublication',
      captureScroll: 'target',
      captureScrollSelector: '.contractVerificationPublication',
      requiredControls: ['Edit and recheck', 'Publish source'],
      requiredText: [
        'Source check',
        'Matched locally',
        'Publishes source and metadata permanently to Sourcify',
        'may forward them to Etherscan, Blockscout, or Routescan'
      ]
    }))
  ),
  ...[
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].map(([geometry, logicalHeight]) => ({
    id: `dash-contract-verification-result-${geometry}-1`,
    renderer: 'dash',
    state: 'contract-verification',
    variant: 'result',
    scale: 1,
    logicalWidth: 620,
    logicalHeight,
    action: {
      type: 'sequence',
      steps: [
        { type: 'clickCheckboxText', text: 'no constructor arguments' },
        { type: 'clickCheckboxText', text: 'direct Etherscan submission' }
      ]
    },
    ready: '.contractVerificationResult',
    requiredControls: ['Refresh status', 'Submit directly to Etherscan'],
    requiredText: [
      'Verification status',
      'Sourcify',
      'Published',
      'Blockscout',
      'Verified',
      'directly to Etherscan'
    ]
  })),
  ...[
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].map(([geometry, logicalHeight]) => ({
    id: `dash-contract-verification-direct-unknown-${geometry}-1`,
    renderer: 'dash',
    state: 'contract-verification',
    variant: 'direct-transport-unknown',
    scale: 1,
    logicalWidth: 620,
    logicalHeight,
    ready: '.contractVerificationResult',
    requiredControls: ['Check another contract', 'Refresh status'],
    requiredText: [
      'Verification status',
      'Etherscan · direct',
      'Status unknown',
      'Etherscan’s response was not confirmed. Wren will not submit this publication again; check the contract on Etherscan later.'
    ]
  })),
  ...INTERFACE_SCALES.flatMap((scale) =>
    [
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ].map(([geometry, logicalHeight]) => ({
      id: `dash-inspector-${geometry}-${scale}`,
      renderer: 'dash',
      state: 'inspector',
      scale,
      logicalWidth: 620,
      logicalHeight,
      action: {
        type: 'sequence',
        steps: [
          { type: 'clickText', text: 'Calldata' },
          { type: 'inputLabel', label: 'Calldata', value: '0x12345678' },
          { type: 'inputLabel', label: 'Chain ID optional', value: '1' },
          { type: 'clickText', text: 'Inspect' }
        ]
      },
      ready: '.inspectorResult',
      requiredControls: ['Transaction', 'Calldata', 'EIP-712', 'JSON-RPC', 'Inspect', 'Copy selector'],
      requiredText: [
        'Inspector',
        'Read-only',
        'Uses your configured RPC',
        'Unknown function',
        '0x12345678',
        'Simulation'
      ]
    }))
  ),
  ...INTERFACE_SCALES.flatMap((scale) =>
    [
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ].map(([geometry, logicalHeight]) => ({
      id: `dash-deployment-form-${geometry}-${scale}`,
      renderer: 'dash',
      state: 'deployment',
      scale,
      logicalWidth: 620,
      logicalHeight,
      ready: '.deploymentForm',
      layoutExpectations: [
        {
          kind: 'computed-style',
          selector: '.contracts, .deployment',
          property: 'overflowY',
          value: 'visible'
        },
        {
          kind: 'edge-clearance',
          selector: '.deploymentForm .wrenInput',
          container: '.contractsPanel',
          inset: 2
        },
        ...(geometry === 'short'
          ? [
              {
                kind: 'computed-style',
                selector: '.deploymentActionShelf',
                property: 'backgroundColor',
                value: 'rgba(0, 0, 0, 0)'
              }
            ]
          : []),
        ...(geometry === 'full' ? [{ kind: 'scroll-fits', selector: '.dashMainScroll' }] : [])
      ],
      requiredControls: [
        'Account',
        'Network',
        'Deployment data',
        'Optional native value',
        'Check deployment'
      ],
      requiredText: [
        'Contracts',
        'Deploy contract',
        'Workshop Software Account With A Long Name',
        'Optimism',
        'configured RPC',
        'Uses your configured RPC'
      ]
    }))
  ),
  ...INTERFACE_SCALES.flatMap((scale) =>
    [
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ].map(([geometry, logicalHeight]) => ({
      id: `dash-deployment-result-${geometry}-${scale}`,
      renderer: 'dash',
      state: 'deployment',
      scale,
      logicalWidth: 620,
      logicalHeight,
      action: {
        type: 'sequence',
        steps: [
          { type: 'inputLabel', label: 'Deployment data', value: '0x60006000' },
          { type: 'inputLabel', label: 'Optional native value', value: '0.01' },
          { type: 'clickText', text: 'Check deployment' }
        ]
      },
      ready: '.deploymentEvidence',
      captureScroll: 'target',
      captureScrollSelector: '.deploymentEvidence',
      layoutExpectations:
        geometry === 'short'
          ? [
              {
                kind: 'computed-style',
                selector: '.deploymentActionShelf',
                property: 'backgroundColor',
                value: 'rgba(0, 0, 0, 0)'
              }
            ]
          : [],
      requiredControls: ['Edit and recheck', 'Review deployment'],
      requiredText: [
        'Check results',
        'Deployment details',
        'Provisional CREATE address',
        'Uses your configured RPC'
      ]
    }))
  ),
  ...[
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].map(([geometry, logicalHeight]) => ({
    id: `dash-deployment-abandon-${geometry}-1`,
    renderer: 'dash',
    state: 'deployment',
    scale: 1,
    logicalWidth: 620,
    logicalHeight,
    action: {
      type: 'sequence',
      steps: [
        { type: 'inputLabel', label: 'Deployment data', value: '0x60006000' },
        { type: 'clickText', text: 'Back' }
      ]
    },
    ready: '.deploymentAbandonDialog[aria-modal="true"]',
    expectedInitialFocus: 'Keep editing',
    requiredControls: ['Keep editing', 'Discard and leave'],
    requiredText: [
      'Discard this deployment?',
      'Leaving now clears the deployment data and any prepared evidence.',
      'Nothing has been signed or broadcast.'
    ]
  })),
  {
    id: 'dash-inspector-result-full-1',
    renderer: 'dash',
    state: 'inspector',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: {
      type: 'sequence',
      steps: [
        { type: 'clickText', text: 'Calldata' },
        { type: 'inputLabel', label: 'Calldata', value: '0x12345678' },
        { type: 'inputLabel', label: 'Chain ID optional', value: '1' },
        { type: 'clickText', text: 'Inspect' }
      ]
    },
    ready: '.inspectorResult',
    requiredControls: ['Copy selector'],
    requiredText: ['Read-only', 'Unknown function', '0x12345678'],
    captureScroll: 'target',
    captureScrollSelector: '.inspectorMissing',
    captureScrollOffset: -220
  },
  ...INTERFACE_SCALES.flatMap((scale) =>
    [
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ].map(([geometry, logicalHeight]) => ({
      id: `tray-account-guardrail-editor-${geometry}-${scale}`,
      renderer: 'tray',
      state: 'account-permissions',
      scale,
      logicalWidth: 620,
      logicalHeight,
      action: { type: 'clickText', text: 'Edit guardrail · Ethereum (0x1)' },
      ready: '.dappGuardrailEditor',
      layoutExpectations: [
        { kind: 'viewport-bottom', selector: '.guardrailEditorView' },
        { kind: 'scroll-overflows', selector: '.guardrailEditorView[data-wren-scroll-below]' }
      ],
      expectedInitialFocus: 'When a request exceeds a restriction',
      requiredControls: [
        'Close editor',
        'When a request exceeds a restriction',
        'Request targets',
        'Approval spenders',
        'Set native-value ceiling',
        'Set token ceilings',
        'Set allowed-until time',
        'Remove guardrail',
        'Save changes'
      ],
      requiredText: [
        'Request guardrail',
        'Requests still require your review',
        'Enter whole base-unit amounts'
      ]
    }))
  ),
  ...[
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].map(([geometry, logicalHeight]) => ({
    id: `tray-account-access-revoke-${geometry}-1`,
    renderer: 'tray',
    state: 'account-permissions',
    scale: 1,
    logicalWidth: 620,
    logicalHeight,
    action: { type: 'clickText', text: 'Revoke access' },
    ready: '.revokeAccessDialog',
    expectedInitialFocus: 'Cancel',
    requiredControls: ['Cancel', 'Confirm revoke'],
    requiredText: [
      'Revoke access for https://treasury.workshop.example?',
      'Its guardrails will be removed, and it must request access again.'
    ]
  })),
  ...[
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].map(([geometry, logicalHeight]) => ({
    id: `tray-account-access-clear-${geometry}-1`,
    renderer: 'tray',
    state: 'account-permissions',
    scale: 1,
    logicalWidth: 620,
    logicalHeight,
    action: { type: 'clickText', text: 'Revoke all app access' },
    ready: '.clearPermissionsConfirm',
    expectedInitialFocus: 'Cancel',
    requiredControls: ['Cancel', 'Confirm revoke'],
    requiredText: [
      'Revoke all app access?',
      'External apps will lose access to this account.',
      'Their guardrails will be removed, and they must request access again.'
    ]
  })),
  {
    id: 'tray-account-access-revoke-failed-short-1',
    renderer: 'tray',
    state: 'account-permissions',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    action: {
      type: 'sequence',
      delayMs: 650,
      steps: [
        { type: 'clickText', text: 'Revoke access' },
        { type: 'clickText', text: 'Confirm revoke' }
      ]
    },
    ready: '.revokeAccessFailure',
    expectedInitialFocus: 'Confirm revoke',
    requiredControls: ['Cancel', 'Confirm revoke'],
    requiredText: [
      'Revoke access for https://treasury.workshop.example?',
      'Revocation confirmation is unavailable. Wren will keep checking for the access change.'
    ]
  },
  ...['left', 'right'].map((glideSide) => ({
    id: `tray-account-access-revoke-workspace-${glideSide}-1`,
    renderer: 'tray',
    state: 'account-permissions',
    glideSide,
    workspaceOpen: true,
    scale: 1,
    logicalWidth: 1240,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: { type: 'clickText', text: 'Revoke access' },
    ready: '.revokeAccessDialog',
    expectedInitialFocus: 'Cancel',
    requiredControls: ['Cancel', 'Confirm revoke'],
    requiredText: [
      'Revoke access for https://treasury.workshop.example?',
      'Its guardrails will be removed, and it must request access again.'
    ],
    layoutExpectations: [
      { kind: 'edge-clearance', selector: '.revokeAccessPanel', container: '#panel', inset: 16 }
    ]
  })),
  {
    id: 'tray-account-guardrail-native-source-full-1',
    renderer: 'tray',
    state: 'account-permissions',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: { type: 'sequence', steps: [{ type: 'clickText', text: 'Add guardrail · Ethereum (0x1)' }] },
    ready: '.dappGuardrailEditor',
    requiredText: [
      '22222222-2222-4222-8222-222222222222',
      'Native app · bound to the source below',
      'B7mKnX3q8A2dL5pR9vT4wY6cF1hJ0sUeZgQxN2oC7iM'
    ]
  },
  {
    id: 'tray-account-guardrail-save-busy-full-1',
    renderer: 'tray',
    state: 'account-permissions',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: {
      type: 'sequence',
      steps: [
        { type: 'clickText', text: 'Edit guardrail · Ethereum (0x1)' },
        { type: 'clickText', text: 'Save changes' },
        { type: 'clickText', text: 'Confirm save' }
      ]
    },
    ready: '.dappGuardrailConfirm[aria-busy="true"]',
    requiredText: ['Save guardrail changes?', 'Saving…']
  },
  {
    id: 'tray-account-guardrail-save-error-full-1',
    renderer: 'tray',
    state: 'account-permissions',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: {
      type: 'sequence',
      steps: [
        { type: 'clickText', text: 'Edit guardrail · Ethereum (0x1)' },
        { type: 'clickText', text: 'Save changes' },
        { type: 'clickText', text: 'Confirm save' }
      ]
    },
    ready: '.dappGuardrailMessage-alert',
    captureScroll: 'bottom',
    captureScrollSelector: '.permissionsLedgerView',
    requiredControls: ['Remove guardrail', 'Save changes'],
    requiredText: ['Wren could not save this guardrail. Nothing changed. Try again.']
  },
  ...INTERFACE_SCALES.flatMap((scale) => [
    transactionLookalikeScenario('full', scale, FULL_SHELL_HEIGHT),
    transactionLookalikeScenario('short', scale, SHORT_SHELL_HEIGHT),
    transactionDeploymentScenario('full', scale, FULL_SHELL_HEIGHT),
    transactionDeploymentScenario('short', scale, SHORT_SHELL_HEIGHT),
    ...[
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ].map(([geometry, logicalHeight]) => ({
      id: `tray-account-address-qr-${geometry}-${scale}`,
      renderer: 'tray',
      state: 'account-home',
      scale,
      logicalWidth: 620,
      logicalHeight,
      action: { type: 'clickText', text: 'Receive' },
      ready: '.receivePanel',
      requiredText: ['Receive assets'],
      layoutExpectations: [{ kind: 'size', selector: '.receivePanel .qrCode', width: 185, height: 185 }]
    }))
  ]),
  {
    id: 'tray-wallet-calls-funding-full-1',
    renderer: 'tray',
    state: 'wallet-calls-funding',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.walletCallsFundingRecovery',
    requiredControls: ['Copy address', 'Show receive QR', 'Reject request', 'Recheck'],
    requiredText: [
      'More funds needed',
      'Add ETH on Optimism Mainnet — Community RPC.',
      'Amounts at last check',
      'AVAILABLE',
      'REQUIRED',
      'MISSING'
    ],
    layoutExpectations: [
      { kind: 'text-unclipped', selector: '.walletCallsFundingRecovery .requestActionContextCopy' },
      { kind: 'viewport-bottom', selector: '.walletCallsFundingRecovery' }
    ]
  },
  {
    id: 'tray-wallet-calls-funding-qr-full-1',
    renderer: 'tray',
    state: 'wallet-calls-funding',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: { type: 'clickText', text: 'Show receive QR' },
    ready: '.transactionFundingQr',
    requiredControls: ['Copy address', 'Hide receive QR', 'Reject request', 'Recheck'],
    requiredText: ['More funds needed', 'Amounts at last check'],
    layoutExpectations: [
      { kind: 'text-unclipped', selector: '.walletCallsFundingRecovery .requestActionContextCopy' },
      { kind: 'viewport-bottom', selector: '.walletCallsFundingRecovery' }
    ]
  },
  ...INTERFACE_SCALES.flatMap((scale) =>
    [
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ].flatMap(([geometry, logicalHeight]) => [
      {
        id: `dash-address-book-list-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'address-book-list',
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: '.addressBookList',
        layoutExpectations: [{ kind: 'scroll-fits', selector: '.dashMainScroll' }],
        requiredControls: [
          'Copy address for Operations multisig with a deliberately long label',
          'Edit Operations multisig with a deliberately long label',
          'Remove Operations multisig with a deliberately long label'
        ],
        requiredText: [
          'Quarterly treasury recipient',
          'Checked 2026-08-18 · Compared with the deployment record on a separate device',
          '0x3333333333333333333333333333333333333333'
        ]
      },
      {
        id: `dash-address-book-editor-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'address-book-editor',
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: '.addressBookEditor',
        requiredControls: ['Save contact'],
        requiredText: ['Address check', 'Checked outside Wren', 'Address check · optional']
      },
      {
        id: `dash-send-recipient-picker-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'send-recipient-picker',
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: '.sendRecentRecipients',
        expectedInitialFocus: 'Search recipients',
        requiredControls: [
          'Workshop Software Account With A Long Name',
          'Operations multisig with a deliberately long label',
          'Recent recipient 0x5555555555555555555555555555555555555555'
        ],
        requiredText: [
          'ACTIVE ACCOUNTS',
          'SAVED CONTACTS',
          'RECENT RECIPIENTS',
          'Previously used on this device',
          '0x5555555555555555555555555555555555555555'
        ]
      },
      {
        id: `dash-settings-recent-recipients-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'settings-recent-recipients',
        settingsCategory: 'privacy',
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: '#wren-settings-privacy',
        requiredControls: ['Save recent recipients', 'Clear'],
        requiredText: [
          'PRIVACY',
          'Recent recipients',
          'Remember recipients from successful sends on this device.',
          'Excluded from backups.'
        ],
        captureScroll: 'target',
        captureScrollSelector: '#wren-settings-privacy'
      },
      {
        id: `dash-send-confirmed-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'send-confirmed',
        scale,
        logicalWidth: 620,
        logicalHeight,
        action: {
          type: 'sequence',
          delayMs: 450,
          steps: [
            { type: 'inputLabel', label: 'To', value: '0x2222222222222222222222222222222222222222' },
            { type: 'inputLabel', label: 'Amount', value: '0.25' },
            { type: 'clickText', text: 'Review send' },
            {
              type: 'setRequestStatus',
              account: '0x9A91D79cB7d27d71E109F4DFD177475E1D35dD02',
              requestId: 'qualification-send-request',
              status: 'confirmed'
            }
          ]
        },
        ready: '.sendRequestStateSuccess',
        requiredControls: ['Copy address', 'View contact', 'Close'],
        requiredText: ['Transaction confirmed', 'Garden Friend', '0x2222222222222222222222222222222222222222']
      },
      {
        id: `dash-send-max-review-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'send-max-review',
        scale,
        logicalWidth: 620,
        logicalHeight,
        action: {
          type: 'sequence',
          delayMs: 300,
          steps: [
            { type: 'inputLabel', label: 'To', value: '0x2222222222222222222222222222222222222222' },
            { type: 'clickText', text: 'Use Max' },
            { type: 'clickText', text: 'Review maximum send' }
          ]
        },
        ready: '.sendQuotePanelReview',
        requiredControls: ['Edit amount', 'Review transaction'],
        requiredText: [
          'Review maximum send',
          'Maximum fee reserve',
          'Unused fee reserve stays in your account',
          'Fee details'
        ]
      },
      {
        id: `dash-send-sweep-review-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'send-sweep-review',
        scale,
        logicalWidth: 620,
        logicalHeight,
        action: {
          type: 'sequence',
          delayMs: 300,
          steps: [
            { type: 'clickText', text: 'Sweep assets' },
            { type: 'inputLabel', label: 'To', value: '0x2222222222222222222222222222222222222222' },
            { type: 'selectLabel', label: 'Network', value: '10' },
            { type: 'clickCheckboxText', text: 'USDC' },
            { type: 'clickText', text: 'Review 1 transfer' }
          ]
        },
        ready: '.sendSweepReview',
        requiredControls: ['Copy full sweep recipient address', 'Back to selection', 'Queue 1 transfer'],
        requiredText: [
          'Separate transfers',
          'Completed transfers remain',
          'Exact ordered calls (1)',
          'Quote expires'
        ]
      }
    ])
  ),
  {
    id: 'dash-address-book-remove-short-1.5',
    renderer: 'dash',
    state: 'address-book-list',
    variant: 'remove',
    scale: 1.5,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    action: {
      type: 'clickText',
      text: 'Remove Operations multisig with a deliberately long label'
    },
    ready: '.addressBookRemovalDialog[aria-modal="true"]',
    requiredControls: ['Cancel', 'Confirm removing Operations multisig with a deliberately long label'],
    requiredText: [
      'Remove Operations multisig with a deliberately long label?',
      'This removes the saved contact from Wren. Funds are not affected.'
    ]
  },
  {
    id: 'dash-settings-recent-clear-short-1.5',
    renderer: 'dash',
    state: 'settings-recent-recipients',
    settingsCategory: 'privacy',
    variant: 'clear',
    scale: 1.5,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    action: { type: 'clickText', text: 'Clear' },
    ready: '.recentRecipientsDialog',
    expectedInitialFocus: 'Cancel',
    requiredControls: ['Cancel', 'Clear recipients'],
    requiredText: ['Clear recent recipients?', 'This cannot be undone.', 'Saved contacts are not affected.'],
    captureScroll: 'target',
    captureScrollSelector: '.recentRecipientsDialog'
  },
  {
    id: 'dash-add-token-selector-short-1',
    renderer: 'dash',
    state: 'add-token-selector',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.originSwapChainList',
    requiredControls: ['Ethereum', 'Optimism Mainnet — Community RPC', 'Workshop Chain', 'Open networks'],
    requiredText: ['Select a network']
  },
  {
    id: 'dash-add-token-details-full-1',
    renderer: 'dash',
    state: 'add-token-details',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.newTokenDetails',
    requiredControls: ['Add token'],
    requiredText: ['Token details detected.', 'On Ethereum']
  },
  {
    id: 'tray-transaction-advanced-pending-full-1',
    renderer: 'tray',
    state: 'transaction-responsive',
    variant: 'advanced-pending',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.requestSign:disabled',
    requiredControls: ['Copy transaction recipient address'],
    requiredText: ['Additional checks pending', 'Final checks', 'Finishing checks']
  },
  {
    id: 'tray-transaction-advanced-partial-full-1',
    renderer: 'tray',
    state: 'transaction-responsive',
    variant: 'advanced-partial',
    viewData: true,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.transactionEvidenceGroupDisclosure',
    requiredText: ['Execution', 'Raw data']
  },
  ...[
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].flatMap(([geometry, logicalHeight]) =>
    [
      ['advanced-partial', ['Partial preview', 'Token preview unavailable']],
      ['preview-unavailable', ['Preview unavailable']]
    ].map(([variant, labels]) => ({
      id: `tray-transaction-${variant}-review-${geometry}-1`,
      renderer: 'tray',
      state: 'transaction-responsive',
      variant,
      scale: 1,
      logicalWidth: 620,
      logicalHeight,
      ready: '#panel:has(.transactionReviewSummaryStatus) .requestSign:not(:disabled)',
      requiredText: labels,
      requiredControls: ['Copy transaction recipient address', 'Decline', 'Sign transaction'],
      layoutExpectations: [{ kind: 'viewport-bottom', selector: '.signingDecisionShelf' }]
    }))
  ),
  {
    id: 'tray-transaction-partial-execution-short-1',
    renderer: 'tray',
    state: 'transaction-responsive',
    variant: 'advanced-partial',
    viewData: true,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    action: { type: 'clickText', text: 'Execution' },
    ready: '.transactionEvidenceGroupDisclosure[open]',
    requiredText: ['Execution check', 'eth_call', 'RPC-Reported Execution Trace', 'Block 291', 'Raw data']
  },
  {
    id: 'tray-transaction-asset-changes-full-1',
    renderer: 'tray',
    state: 'transaction-responsive',
    variant: 'asset-changes',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.transactionReviewAssetChanges',
    requiredText: ['Estimated changes', 'ETH', '1 ETH', 'Wrapped Ether', '1 WETH'],
    layoutExpectations: [
      ...WALLET_VIEW_CHROME,
      ...FOCUSED_WINDOW_SURFACE,
      {
        kind: 'full-width',
        selector: '.transactionReviewAssetChanges',
        container: '.transactionReviewOverview'
      },
      {
        kind: 'computed-style',
        selector: '.transactionReviewAssetChangesHeader',
        property: 'minHeight',
        value: '22px'
      },
      {
        kind: 'computed-style',
        selector: '.transactionReviewAssetChange',
        property: 'minHeight',
        value: '62px'
      },
      {
        kind: 'computed-style',
        selector: '.transactionReviewAssetChanges',
        property: 'borderTopWidth',
        value: '0px'
      },
      {
        kind: 'computed-style',
        selector: '.transactionReviewAssetChange',
        property: 'borderTopWidth',
        value: '0px'
      },
      {
        kind: 'hidden',
        selector: '.txSendingValue'
      }
    ]
  },
  ...[
    ['pending', ['0x333333…', '2500000 base units']],
    ['ready', ['New Token', '2.5 NEW']],
    ['balance-ready', ['New Token', '2.5 NEW']],
    ['no-decimals', ['New Token', '2500000 base units']],
    ['wrong-chain', ['0x333333…', '2500000 base units']],
    ['zero-decimals', ['Whole Token', '42 WHOLE']],
    ['nft', ['#42']]
  ].map(([variant, text]) => ({
    id: `tray-transaction-asset-metadata-${variant}-full-1`,
    renderer: 'tray',
    state: 'transaction-responsive',
    variant: `asset-metadata-${variant}`,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.transactionReviewAssetChanges',
    requiredText: ['Estimated changes', 'yearn finance', 'YFI', ...text],
    ...(['ready', 'balance-ready'].includes(variant)
      ? { action: { type: 'enrichTransactionToken', balance: variant === 'balance-ready' } }
      : {})
  })),
  ...INTERFACE_SCALES.flatMap((scale) => [
    {
      id: `tray-transaction-trace-summary-full-${scale}`,
      renderer: 'tray',
      state: 'transaction-responsive',
      variant: 'trace-asset-changes',
      scale,
      logicalWidth: 620,
      logicalHeight: FULL_SHELL_HEIGHT,
      ready: '.transactionReviewAssetChanges',
      requiredText: ['Estimated changes', 'Wrapped Ether', '1 WETH']
    },
    {
      id: `tray-transaction-trace-details-full-${scale}`,
      renderer: 'tray',
      state: 'transaction-responsive',
      variant: 'trace-asset-changes',
      viewData: true,
      scale,
      logicalWidth: 620,
      logicalHeight: FULL_SHELL_HEIGHT,
      ready: '.simulationEffectsNotice',
      requiredText: ['Token effects', 'RPC trace · Block 291']
    }
  ]),
  {
    id: 'tray-transaction-approval-full-1',
    renderer: 'tray',
    state: 'transaction-responsive',
    variant: 'approval',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.transactionReviewMain',
    requiredText: [
      'Allow token spending',
      '890',
      'USDC',
      'Spend limit',
      'Spender',
      'Token contract',
      'Signing with'
    ],
    layoutExpectations: [
      {
        kind: 'contained',
        selector: '.transactionReviewApprovalLimit',
        container: '.transactionReviewTokenApproval'
      },
      {
        kind: 'contained',
        selector: '.transactionReviewApprovalSpender',
        container: '.transactionReviewTokenApproval'
      },
      { kind: 'viewport-bottom', selector: '.signingDecisionShelf' },
      { kind: 'hidden', selector: '.signingReviewDetails:not([open]) .transactionNonceButton' }
    ]
  },
  {
    id: 'tray-transaction-approval-false-short-1',
    renderer: 'tray',
    state: 'transaction-responsive',
    variant: 'approval-false',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '#panel:has(.transactionReviewSummaryStatus) .requestSign:not(:disabled)',
    requiredText: ['Allow token spending', 'Token call returned false', 'Partial preview', 'Spender'],
    requiredControls: ['Decline', 'Sign transaction'],
    layoutExpectations: [{ kind: 'viewport-bottom', selector: '.signingDecisionShelf' }]
  },
  {
    id: 'tray-transaction-approval-editor-full-1',
    renderer: 'tray',
    state: 'transaction-responsive',
    variant: 'approval',
    adjustApproval: true,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: {
      type: 'sequence',
      delayMs: 150,
      steps: [
        { type: 'clickText', text: 'Unlimited' },
        { type: 'clickText', text: 'Requested' },
        { type: 'clickText', text: 'Custom' },
        { type: 'inputLabel', label: 'Custom amount', value: '42' },
        { type: 'clickText', text: 'Update' },
        { type: 'clickText', text: 'Requested' },
        { type: 'clickText', text: 'Revoke' }
      ]
    },
    ready: '.wrenTokenApprovalEditor',
    requiredControls: ['Back', 'Requested', 'Unlimited', 'Custom', 'Revoke'],
    requiredText: ['Token approval', 'Spending limit', '0', 'Changes apply to this transaction immediately.'],
    layoutExpectations: [
      { kind: 'viewport-bottom', selector: '.wrenTokenApprovalEditor' },
      {
        kind: 'computed-style',
        selector: '.wrenTokenApprovalModes',
        property: 'gap',
        value: '4px'
      },
      {
        kind: 'computed-style',
        selector: '.wrenTokenApprovalContext',
        property: 'borderTopWidth',
        value: '0px'
      },
      {
        kind: 'computed-style',
        selector: '.wrenTokenApprovalContext > div',
        property: 'borderTopWidth',
        value: '0px'
      },
      {
        kind: 'computed-style',
        selector: '.wrenTokenApprovalRevoke',
        property: 'minHeight',
        value: '44px'
      }
    ]
  },
  ...[
    ['trezor-waiting', 'Waiting for Trezor', 'Continue in Trezor Suite, then approve on your device.'],
    ['trezor-slow', 'Still waiting for Trezor', 'Check your Trezor and approve the transaction.'],
    [
      'trezor-delayed',
      'Still waiting for Trezor',
      'Check that your Trezor is connected and showing this transaction.'
    ]
  ].map(([variant, title, detail]) => ({
    id: `tray-transaction-${variant}-full-1`,
    renderer: 'tray',
    state: 'transaction-responsive',
    variant,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.requestApproveSigning',
    requiredControls: ['Cancel'],
    requiredText: [title, detail]
  })),
  ...[
    ['method-verified', 'Method verified · ABI source: Sourcify', 'Workshop Token', 'transfer'],
    ['method-standard', 'Method identified · ABI source: Standard ERC-20 ABI', 'Workshop Token', 'transfer'],
    [
      'method-retained',
      'Showing method details retained from an earlier decode.',
      'Workshop Token',
      'transfer'
    ],
    [
      'method-selector',
      'Possible method: transfer(address,uint256)',
      'Selector match only. Arguments are not decoded.'
    ],
    ['method-unknown', 'Contract method not identified', 'Selector', '0x12345678']
  ].map(([variant, ...requiredText]) => ({
    id: `tray-transaction-${variant}-full-1`,
    renderer: 'tray',
    state: 'transaction-responsive',
    variant,
    viewData: true,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.decodedDataContract',
    requiredText
  })),
  {
    id: 'tray-transaction-method-verified-short-1',
    renderer: 'tray',
    state: 'transaction-responsive',
    variant: 'method-verified',
    viewData: true,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.decodedDataContract',
    requiredText: ['Method verified · ABI source: Sourcify', 'Workshop Token', 'transfer']
  },
  {
    id: 'dash-notify-remove-network-short-1',
    renderer: 'dash',
    state: 'dash-notify-remove-network',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '[role="dialog"][aria-label="Remove Optimism Mainnet?"]',
    expectedInitialFocus: 'Cancel',
    requiredControls: ['Cancel', 'Remove network'],
    requiredText: ['Remove Optimism Mainnet?', 'This removes the network from Wren.'],
    layoutExpectations: [
      {
        kind: 'computed-style',
        selector: '.notifyNetworkRemoval',
        property: 'backdropFilter',
        value: 'blur(4px)'
      }
    ]
  },
  {
    id: 'tray-transaction-method-verified-full-1.5',
    renderer: 'tray',
    state: 'transaction-responsive',
    variant: 'method-verified',
    viewData: true,
    scale: 1.5,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.decodedDataContract',
    requiredText: ['Method verified · ABI source: Sourcify', 'Workshop Token', 'transfer']
  },
  {
    id: 'tray-transaction-trezor-delayed-full-1.5',
    renderer: 'tray',
    state: 'transaction-responsive',
    variant: 'trezor-delayed',
    scale: 1.5,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.requestApproveSigning',
    requiredControls: ['Cancel'],
    requiredText: [
      'Still waiting for Trezor',
      'Check that your Trezor is connected and showing this transaction.'
    ]
  },
  {
    id: 'dash-account-chooser-full-1',
    renderer: 'dash',
    state: 'account-chooser',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.addAccountsChooser',
    requiredControls: [
      'Create wallet',
      'Import wallet',
      'Connect hardware wallet',
      'Watch address',
      'Create private key'
    ],
    requiredText: ['Add account', 'Advanced']
  },
  {
    id: 'dash-account-weak-password-short-1.5',
    renderer: 'dash',
    state: 'account-create-weak-password',
    scale: 1.5,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    action: {
      type: 'sequence',
      steps: [
        { type: 'inputLabel', label: 'Create password', value: 'aaaaaaaa', delayMs: 650 },
        { type: 'clickCheckboxText', text: 'I understand this password may be weak.' }
      ]
    },
    ready: '.addAccountItemOptionPasswordConsent',
    requiredControls: ['Continue'],
    requiredText: ['Repeats like "aaa" are easy to guess', 'I understand this password may be weak.'],
    layoutExpectations: [
      { kind: 'scroll-fits', selector: '.addAccountItemOptionSetupFrame[aria-hidden="false"]' }
    ]
  },
  ...INTERFACE_SCALES.flatMap((scale) =>
    [
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ].flatMap(([geometry, logicalHeight]) => [
      {
        id: `dash-account-create-phrase-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'account-create-phrase',
        scale,
        logicalWidth: 620,
        logicalHeight,
        action: generatedWalletPresentationAction(),
        ready: '.generatedWalletFrame[aria-hidden="false"] .generatedWalletPhrase',
        requiredControls: ['Copy recovery phrase', "I've written it down"],
        requiredText: [
          'Your recovery phrase',
          'Write these 12 words down in order. Wren will not show them again.',
          'Clipboard clears after 60 seconds; clipboard history may retain it.',
          'Wallet setup expires in 10 minutes.',
          'Leaving now deletes this new wallet.'
        ],
        layoutExpectations: [GENERATED_EXPIRY_COLOR]
      },
      {
        id: `dash-account-create-private-key-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'account-create-private-key',
        scale,
        logicalWidth: 620,
        logicalHeight,
        action: generatedWalletPresentationAction(),
        ready: '.generatedWalletFrame[aria-hidden="false"] .generatedWalletEvidence',
        requiredControls: ['Copy address', 'Show private key', 'Copy private key'],
        requiredText: [
          'Your private key',
          'Account address',
          'Save this private key. It is shown only during setup.',
          "I've saved my key",
          'Clipboard clears after 60 seconds; clipboard history may retain it.',
          'Wallet setup expires in 10 minutes.',
          'Leaving now deletes this new account.'
        ],
        layoutExpectations: [GENERATED_EXPIRY_COLOR]
      },
      {
        id: `dash-account-verify-phrase-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'account-create-phrase',
        scale,
        logicalWidth: 620,
        logicalHeight,
        action: generatedWalletVerificationAction('phrase'),
        ready: '.generatedWalletFrame[aria-hidden="false"] .generatedWalletVerify',
        requiredText: [
          'Verify your backup',
          'Enter the requested words from your saved copy.',
          'Word 2',
          'Word 6',
          'Word 10',
          'Wallet setup expires in 10 minutes.',
          'Leaving now deletes this new wallet.'
        ],
        layoutExpectations: [GENERATED_EXPIRY_COLOR]
      },
      {
        id: `dash-account-verify-private-key-${geometry}-${scale}`,
        renderer: 'dash',
        state: 'account-create-private-key',
        scale,
        logicalWidth: 620,
        logicalHeight,
        action: generatedWalletVerificationAction('private-key'),
        ready: '.generatedWalletFrame[aria-hidden="false"] .generatedWalletKeyInput',
        requiredText: [
          'Verify your backup',
          'Enter the private key from your saved copy.',
          'Wallet setup expires in 10 minutes.',
          'Leaving now deletes this new account.'
        ],
        layoutExpectations: [GENERATED_EXPIRY_COLOR]
      }
    ])
  ),
  {
    id: 'dash-account-add-watch-full-1',
    renderer: 'dash',
    state: 'account-add-watch',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.addAccountItemSmart .addAccountItemOptionInput.address',
    requiredText: ['Watch account', 'Follow balances and activity without adding signing access.']
  },
  {
    id: 'dash-account-add-seed-full-1',
    renderer: 'dash',
    state: 'account-add-seed',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.addAccountItemOptionInput.phrase',
    requiredText: ['Recovery phrase', 'Import wallet']
  },
  {
    id: 'dash-account-add-trezor-full-1',
    renderer: 'dash',
    state: 'account-add-trezor',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.addAccountItemDeviceArtwork',
    layoutExpectations: [{ kind: 'stacked', selector: '.addAccountItemDevice, .addAccountItemSuiteActions' }],
    requiredControls: ['Connect with Suite'],
    requiredText: ['Trezor', 'Connect with Trezor Suite', 'Open Suite Desktop and connect your Trezor.']
  },
  {
    id: 'dash-trezor-suite-pending-full-1',
    renderer: 'dash',
    state: 'account-add-trezor',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    deferRpcs: ['connectTrezor'],
    action: { type: 'clickText', text: 'Connect with Suite' },
    ready: '.addAccountItemSuiteActions button:disabled',
    layoutExpectations: [{ kind: 'stacked', selector: '.addAccountItemDevice, .addAccountItemSuiteActions' }],
    requiredControls: ['Cancel'],
    requiredText: ['Continue in Trezor Suite…']
  },
  {
    id: 'dash-trezor-suite-retry-full-1',
    renderer: 'dash',
    state: 'account-add-trezor',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    rpcErrors: { connectTrezor: 'Open Trezor Suite, then connect again.' },
    action: { type: 'clickText', text: 'Connect with Suite' },
    ready: '.addAccountItemSuiteActions [role="alert"]',
    layoutExpectations: [{ kind: 'stacked', selector: '.addAccountItemDevice, .addAccountItemSuiteActions' }],
    requiredControls: ['Connect with Suite'],
    requiredText: ['Open Trezor Suite, then connect again.']
  },
  ...['error', 'settled', 'held', 'navigation'].map((variant) => ({
    id: `dash-trezor-reconnect-${variant}-full-1`,
    renderer: 'dash',
    state: 'signer-trezor-reconnect',
    variant,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: { type: 'reconnectSigner' },
    ready: '.expandedSigner',
    requiredControls: ['Connect with Suite'],
    requiredText: ['Connect with Trezor Suite']
  })),
  {
    id: 'dash-accounts-icons-full-1',
    renderer: 'dash',
    state: 'accounts-icons',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.watchAccountIcon',
    requiredControls: ['Create wallet', 'Watch', 'Import'],
    requiredText: ['Accounts', 'No signing accounts yet.', 'Watch account', 'ADD ACCOUNT']
  },
  {
    id: 'dash-accounts-perch-full-1',
    renderer: 'dash',
    state: 'accounts-perch',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.dashAccountsPerch',
    requiredControls: ['Create wallet', 'Watch', 'Import'],
    requiredText: ['Accounts', 'Ledger vault', 'device disconnected', 'Watch account', 'ADD ACCOUNT'],
    layoutExpectations: [{ kind: 'stacked', selector: '.dashAccountsPerch .dashHomeCard' }]
  },
  {
    id: 'dash-seed-locked-full-1',
    renderer: 'dash',
    state: 'signer-seed-locked',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.expandedSigner .signerUnlockInput',
    requiredControls: ['Signer password', 'Remove signer'],
    requiredText: ['Seed Phrase Signer', 'Enter the signer password to unlock', 'Unlock']
  },
  {
    id: 'dash-private-key-locked-full-1',
    renderer: 'dash',
    state: 'signer-ring-locked',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.expandedSigner .signerUnlockInput',
    requiredControls: ['Signer password', 'Remove signer'],
    requiredText: ['Private Key Signer', 'Enter the signer password to unlock', 'Unlock']
  },
  {
    id: 'dash-settings-full-1',
    renderer: 'dash',
    state: 'settings',
    settingsCategory: 'general',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.wrenSettings',
    requiredText: ['DESKTOP BEHAVIOR', 'ACCOUNTS AND SIGNING']
  },
  ...[true, false].map((enabled) => ({
    id: `dash-settings-external-services-${enabled ? 'on-short' : 'off-full'}-1`,
    renderer: 'dash',
    state: 'settings',
    settingsCategory: 'privacy',
    externalServices: { enabled, choices: { ipfs: false, offchainEns: false } },
    scale: 1,
    logicalWidth: 620,
    logicalHeight: enabled ? 744 : FULL_SHELL_HEIGHT,
    ready: enabled
      ? '.settingsExternalServiceChoices button[role="switch"]:enabled'
      : '.settingsExternalServiceChoices:has(button:disabled):not(:has(button:enabled))',
    requiredControls: enabled
      ? ['Allow external services', 'USD prices', 'Earn vault data', 'Alchemy token lookup']
      : ['Allow external services'],
    requiredText: ['External services', 'Your configured RPCs and signers stay connected.'],
    layoutExpectations: [
      {
        kind: 'computed-style',
        selector: '.settingsExternalServiceChoices',
        property: 'opacity',
        value: enabled ? '1' : '0.62'
      }
    ]
  })),
  {
    id: 'dash-settings-local-connections-full-1',
    renderer: 'dash',
    state: 'settings-local-connections',
    settingsCategory: 'connections',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '#wren-settings-local-connections',
    requiredControls: ['Copy full connection ID', 'Revoke'],
    requiredText: ['LOCAL CONNECTIONS', 'Authenticated software on this computer.'],
    layoutExpectations: [{ kind: 'hidden', selector: '#wren-settings-token-discovery' }],
    captureScroll: 'target',
    captureScrollSelector: '#wren-settings-local-connections'
  },
  {
    id: 'dash-settings-alchemy-key-short-1',
    renderer: 'dash',
    state: 'settings',
    settingsCategory: 'advanced',
    alchemyKey: 'saved',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.alchemyCredentialActions',
    action: { type: 'clickText', text: 'Remove key' },
    requiredText: ['CONTRACT VERIFICATION', 'TOKEN DISCOVERY', 'Alchemy key removed.'],
    layoutExpectations: [{ kind: 'hidden', selector: '.alchemyCredentialActions button[type="button"]' }]
  },
  {
    id: 'dash-settings-wallet-notifications-full-1',
    renderer: 'dash',
    state: 'settings-local-connections',
    settingsCategory: 'general',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '#wren-settings-wallet-notifications',
    requiredControls: ['Wallet activity notifications'],
    requiredText: [
      'Wallet activity notifications',
      'Show activity alerts while Wren is hidden. Wallet details stay private.'
    ],
    captureScroll: 'target',
    captureScrollSelector: '#wren-settings-wallet-notifications'
  },
  {
    id: 'dash-settings-recovery-full-1',
    renderer: 'dash',
    state: 'settings',
    settingsCategory: 'security',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.recoverySettings',
    requiredControls: ['Export backup', 'Restore backup'],
    requiredText: ['RECOVERY', 'Live balances, rates, and pending requests are left out'],
    captureScroll: 'target',
    captureScrollSelector: '#wren-settings-recovery'
  },
  {
    id: 'dash-settings-contract-verification-short-1.5',
    renderer: 'dash',
    state: 'settings',
    settingsCategory: 'advanced',
    scale: 1.5,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.contractVerificationCredential',
    requiredControls: ['Etherscan API key'],
    requiredText: [
      'CONTRACT VERIFICATION',
      'Not configured',
      'Protected by this device’s OS.',
      'Save',
      'Use 16–128 letters, numbers, underscores, or hyphens.',
      'Excluded from backups.'
    ],
    captureScroll: 'target',
    captureScrollSelector: '#wren-settings-contract-verification'
  },
  {
    id: 'dash-settings-contract-verification-unavailable-short-1.5',
    renderer: 'dash',
    state: 'settings',
    settingsCategory: 'advanced',
    variant: 'credential-status-unavailable',
    scale: 1.5,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.contractVerificationCredentialError',
    requiredText: [
      'CONTRACT VERIFICATION',
      'Storage status unavailable',
      'Secure storage could not be confirmed. Key entry is unavailable.',
      'Credential status unavailable.'
    ],
    captureScroll: 'target',
    captureScrollSelector: '#wren-settings-contract-verification'
  },
  {
    id: 'dash-settings-about-full-1',
    renderer: 'dash',
    state: 'settings',
    settingsCategory: 'general',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.appInfo',
    requiredControls: ['View License', 'Reset Wren'],
    requiredText: ['ABOUT'],
    captureScroll: 'target',
    captureScrollSelector: '#wren-settings-about',
    layoutExpectations: [
      {
        kind: 'computed-style',
        selector: '.appInfo',
        property: 'display',
        value: 'grid'
      }
    ]
  },
  {
    id: 'dash-settings-deferred-update-short-1',
    renderer: 'dash',
    state: 'settings',
    settingsCategory: 'general',
    deferredUpdate: true,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '#wren-settings-about',
    requiredControls: ['Restart and install'],
    requiredText: ['Wren 0.1.15 is ready'],
    captureScroll: 'target',
    captureScrollSelector: '#wren-settings-about'
  },
  {
    id: 'dash-settings-recovery-export-full-1',
    renderer: 'dash',
    state: 'settings',
    settingsCategory: 'security',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: { type: 'clickText', text: 'Export backup' },
    ready: '[role="dialog"][aria-label="Export encrypted backup"]',
    requiredControls: ['Cancel', 'Choose save location'],
    requiredText: ['Wren cannot recover it if you forget it', 'Backup password', 'Confirm password'],
    captureScroll: 'target',
    captureScrollSelector: '#wren-settings-recovery'
  },
  {
    id: 'dash-settings-recovery-restore-full-1',
    renderer: 'dash',
    state: 'settings',
    settingsCategory: 'security',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: { type: 'clickText', text: 'Restore backup' },
    ready: '[role="dialog"][aria-label="Inspect encrypted backup"]',
    requiredControls: ['Cancel', 'Choose backup to inspect'],
    requiredText: ['Choose a backup to preview before restoring.', 'Backup password'],
    captureScroll: 'target',
    captureScrollSelector: '#wren-settings-recovery'
  },
  {
    id: 'dash-settings-recovery-restore-confirm-full-1',
    renderer: 'dash',
    state: 'settings',
    settingsCategory: 'security',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: {
      type: 'sequence',
      steps: [
        { type: 'clickText', text: 'Restore backup' },
        { type: 'inputLabel', label: 'Backup password', value: 'orchard-sparrow-26' },
        { type: 'clickText', text: 'Choose backup to inspect' }
      ]
    },
    ready: '[role="alertdialog"][aria-labelledby="recovery-replace-title"]',
    expectedInitialFocus: 'Cancel',
    requiredControls: ['Cancel', 'Replace this Wren profile'],
    requiredText: ['Version 1', 'Wallet sources', 'replace this device’s current profile'],
    captureScroll: 'target',
    captureScrollSelector: '#wren-settings-recovery'
  },
  {
    id: 'dash-networks-full-1',
    renderer: 'dash',
    state: 'networks',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.dashNetworksCard',
    requiredControls: ['Home', 'Accounts', 'Networks', 'Connected apps', 'Settings', 'Add', 'All', 'Active'],
    requiredText: ['Connected', 'Ethereum', 'Optimism Mainnet', 'Workshop Chain']
  },
  {
    id: 'dash-networks-hover-full-1',
    renderer: 'dash',
    state: 'networks',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: { type: 'hoverText', text: 'Ethereum, Chain ID 1' },
    ready: '.dashNetworksCard',
    requiredText: ['Connected', 'Ethereum'],
    layoutExpectations: [
      {
        kind: 'computed-style',
        selector: '.dashNetworksLedger .network:first-child .signerTop',
        property: 'backgroundColor',
        value: 'rgb(26, 33, 28)'
      }
    ]
  },
  ...[
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].map(([geometry, logicalHeight]) => ({
    id: `dash-connected-apps-${geometry}-1`,
    renderer: 'dash',
    state: 'connected-apps',
    scale: 1,
    logicalWidth: 620,
    logicalHeight,
    ready: '.connectedApps .sliceOrigin',
    layoutExpectations: [
      { kind: 'full-width', selector: '.sliceOriginList', container: '.connectedApps', inset: 20 },
      {
        kind: 'computed-style',
        selector: '.connectedAppsPerch .originTitle',
        property: 'height',
        value: '44px'
      },
      {
        kind: 'computed-style',
        selector: '.connectedAppsPerch .originTitle',
        property: 'textTransform',
        value: 'none'
      },
      { kind: 'size', selector: '.connectedAppsPerch .originTitleIcon', width: 24, height: 44 },
      {
        kind: 'computed-style',
        selector: '.connectedAppsPerch .sliceOrigin',
        property: 'height',
        value: '52px'
      },
      { kind: 'scroll-fits', selector: '.dashMainScroll' }
    ],
    requiredControls: ['Open workshop.example app details, active · no account access'],
    requiredText: [
      'Connected apps',
      'workshop.example',
      'Active · No account access',
      'treasury.example',
      'Inactive · Access to 1 account'
    ]
  })),
  {
    id: 'dash-connected-apps-capped-1',
    renderer: 'dash',
    state: 'connected-apps',
    scale: 1,
    logicalWidth: 530,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.connectedApps .sliceOrigin',
    layoutExpectations: [
      { kind: 'full-width', selector: '.sliceOriginList', container: '.connectedApps', inset: 12 }
    ],
    requiredControls: ['Open workshop.example app details, active · no account access'],
    requiredText: ['Connected apps', 'workshop.example', 'Active · No account access']
  },
  ...[
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].map(([geometry, logicalHeight]) => ({
    id: `dash-connected-app-details-${geometry}-1`,
    renderer: 'dash',
    state: 'connected-apps',
    variant: 'details',
    scale: 1,
    logicalWidth: 620,
    logicalHeight,
    ready: '.connectedAppsDetails .originSwapChainList',
    layoutExpectations: [
      {
        kind: 'full-width',
        selector: '.originSwapChainList',
        container: '.connectedAppsDetails',
        inset: 20
      }
    ],
    requiredControls: ['Optimism Mainnet', 'Manage access'],
    requiredText: [
      'workshop.example',
      'Account access',
      'Manage access',
      'Default network',
      'Ethereum',
      'Optimism Mainnet'
    ]
  })),
  {
    id: 'dash-network-editor-full-1',
    renderer: 'dash',
    state: 'network-editor',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.networkEditor',
    action: { type: 'clickText', text: 'RPC connections' },
    layoutExpectations: [
      { kind: 'scroll-fits', selector: '.dashMainScroll' },
      { kind: 'scroll-fits', selector: '.localSettingsWrap' },
      { kind: 'scroll-fits', selector: '.networkEditor' }
    ],
    requiredControls: ['Done'],
    requiredText: ['Edit Ethereum', 'RPC endpoints', 'Connected', 'Off', '2 of 5 RPC endpoints used']
  },
  {
    id: 'dash-network-editor-short-1',
    renderer: 'dash',
    state: 'network-editor',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.networkEditor',
    action: { type: 'clickText', text: 'RPC connections' },
    layoutExpectations: [
      { kind: 'scroll-fits', selector: '.localSettingsWrap' },
      { kind: 'scroll-fits', selector: '.networkEditorBody' },
      { kind: 'scroll-fits', selector: '.networkEditor' }
    ],
    requiredControls: ['Done'],
    requiredText: ['Edit Ethereum', 'RPC endpoints', 'Connected', 'Off', '2 of 5 RPC endpoints used']
  },
  {
    id: 'dash-network-editor-removable-short-1',
    renderer: 'dash',
    state: 'network-editor',
    variant: 'removable',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.networkEditor',

    layoutExpectations: [
      { kind: 'scroll-fits', selector: '.localSettingsWrap' },

      { kind: 'scroll-fits', selector: '.networkEditor' }
    ],
    requiredControls: ['Remove network', 'Cancel', 'Save changes'],
    requiredText: ['Edit Optimism Mainnet', 'Network name', 'Chain ID']
  },
  {
    id: 'dash-network-add-full-1',
    renderer: 'dash',
    state: 'network-add',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.networkEditor',
    layoutExpectations: [
      { kind: 'scroll-fits', selector: '.dashMainScroll' },
      { kind: 'scroll-fits', selector: '.localSettingsWrap' },
      { kind: 'viewport-bottom', selector: '.networkEditorFooter' }
    ],
    requiredControls: ['Cancel', 'Add network'],
    requiredText: ['Add Base Mainnet', 'RPC endpoints', 'Not checked', '1 of 5 RPC endpoints used']
  },
  {
    id: 'dash-network-add-short-1',
    renderer: 'dash',
    state: 'network-add',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.networkEditor',
    layoutExpectations: [
      { kind: 'scroll-fits', selector: '.localSettingsWrap' },
      { kind: 'scroll-fits', selector: '.networkEditorBody' },
      { kind: 'viewport-bottom', selector: '.networkEditorFooter' }
    ],
    requiredControls: ['Cancel', 'Add network'],
    requiredText: ['Add Base Mainnet', 'RPC endpoints', 'Not checked', '1 of 5 RPC endpoints used']
  },
  {
    id: 'dash-network-add-overflow-short-1',
    renderer: 'dash',
    state: 'network-add',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.networkEditor',
    action: {
      type: 'sequence',
      delayMs: 20,
      steps: Array.from({ length: 4 }, () => ({ type: 'clickText', text: 'Add RPC endpoint' }))
    },
    captureScroll: 'bottom',
    captureScrollSelector: '.networkEditorBody',
    layoutExpectations: [
      { kind: 'scroll-fits', selector: '.localSettingsWrap' },
      { kind: 'scroll-overflows', selector: '.networkEditorBody' },
      { kind: 'viewport-bottom', selector: '.networkEditorFooter' }
    ],
    requiredControls: ['Cancel', 'Add network'],
    requiredText: ['Add Base Mainnet', 'RPC endpoints', '5 of 5 RPC endpoints used', 'Test network']
  },
  {
    id: 'tray-account-startup-full-1',
    renderer: 'tray',
    state: 'account-startup',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.accountSelectorWelcome',
    requiredControls: ['Open dashboard'],
    requiredText: ['Choose an account', 'Trezor Account'],
    layoutExpectations: [
      { kind: 'size', selector: '.panelWorkspaceToggle', width: 38, height: 38 },
      { kind: 'size', selector: '.accountDrawerItemIcon', width: 32, height: 32 },
      { kind: 'size', selector: '.accountDrawerItem', height: 54 },
      {
        kind: 'computed-style',
        selector: '.accountSelector:not(.accountSelectorOpen) .accountSelectorScroll',
        property: 'backgroundColor',
        value: 'rgba(10, 15, 12, 0.38)'
      }
    ]
  },
  {
    id: 'tray-account-startup-short-1.5',
    renderer: 'tray',
    state: 'account-startup',
    scale: 1.5,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.accountSelectorWelcome',
    requiredControls: ['Open dashboard'],
    requiredText: ['Choose an account', 'Trezor Account'],
    layoutExpectations: [{ kind: 'size', selector: '.panelWorkspaceToggle', width: 38, height: 38 }]
  },
  {
    id: 'tray-account-ledger-full-1',
    renderer: 'tray',
    state: 'account-ledger',
    balanceArtwork: true,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.settingsPreviewActions',
    requiredText: [
      'Ethereum',
      'BALANCES',
      'Yearn WETH',
      'ACTIVITY',
      'APPS WITH ACCESS',
      'Signer',
      'Remove account'
    ],
    layoutExpectations: [
      {
        kind: 'aligned-left',
        selector:
          '.requestPreviewHeading > span:first-child, .balancesPreview > .moduleHeader > span:last-child, .activityModule > .moduleHeader > span:last-child, .permissionsModuleHeader > span:last-child',
        with: '.accountPortfolioHeader > span:first-child'
      },
      {
        kind: 'computed-style',
        selector: '.accountPortfolioHeader, .requestPreviewHeading, .accountMainPerch .moduleHeader',
        property: 'lineHeight',
        value: '18px'
      },
      {
        kind: 'computed-style',
        selector: '.accountPortfolioHeader, .requestPreviewHeading, .accountMainPerch .moduleHeader',
        property: 'textTransform',
        value: 'uppercase'
      },
      {
        kind: 'computed-style',
        selector: '.accountPortfolioCard, .accountMainPerch .moduleHeader',
        property: 'paddingTop',
        value: '15px'
      },
      {
        kind: 'computed-style',
        selector: '.requestPreviewContent',
        property: 'paddingTop',
        value: '12px'
      },
      { kind: 'size', selector: '.balancesPreview .signerBalanceIcon', width: 32, height: 32 },
      {
        kind: 'computed-style',
        selector: '.balancesPreview .signerBalanceIcon',
        property: 'top',
        value: '15px'
      },
      {
        kind: 'computed-style',
        selector: '.balancesPreview .signerBalanceIcon',
        property: 'overflow',
        value: 'visible'
      },
      {
        kind: 'size',
        selector: '.balancesPreview .balancesAssetMark .assetMarkGlyphVector > div',
        width: 20,
        height: 20
      }
    ]
  },
  {
    id: 'tray-account-gas-expanded-switched-full-1',
    renderer: 'tray',
    state: 'account-home',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: {
      type: 'sequence',
      steps: [
        { type: 'clickText', text: 'Show gas details for Ethereum' },
        { type: 'clickText', text: 'Next network from Ethereum' }
      ]
    },
    ready: '.gasDetails',
    requiredControls: ['Hide gas details for Optimism Mainnet'],
    requiredText: ['Optimism Mainnet', 'Next base fee', 'Priority fee']
  },
  {
    id: 'tray-account-chain-fallback-narrow-1',
    renderer: 'tray',
    state: 'account-home',
    scale: 1,
    logicalWidth: 520,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.chainMonitorPreview',
    requiredControls: [
      'Previous network from Ethereum',
      'Next network from Ethereum',
      'View Ethereum account on block explorer',
      'Show gas details for Ethereum'
    ],
    requiredText: ['Ethereum', '2', 'gwei', 'Details']
  },
  {
    id: 'tray-account-requests-summary-full-1',
    renderer: 'tray',
    state: 'account-requests-summary',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.requestPreviewItem',
    requiredControls: ['Requests. 3 active. 1 pending. 2 confirming.'],
    requiredText: ['REQUESTS', '1 pending · 2 confirming', 'Review request']
  },
  {
    id: 'tray-account-requests-empty-summary-full-1',
    renderer: 'tray',
    state: 'account-requests-empty-summary',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.requestPreviewEmpty',
    requiredControls: ['Requests'],
    requiredText: ['REQUESTS', 'None pending', 'Requests from connected apps appear here.'],
    layoutExpectations: [
      {
        kind: 'computed-style',
        selector: '.accountModule-requests',
        property: 'height',
        value: '106px'
      }
    ]
  },
  {
    id: 'tray-account-requests-list-full-1',
    renderer: 'tray',
    state: 'account-requests-list',
    glideSide: 'left',
    workspaceOpen: true,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.requestClearAll',
    requiredControls: ['Back', 'Clear all requests'],
    requiredText: ['Requests', '3 requests', 'Clear all', 'WORKSHOP.EXAMPLE', 'GARDEN.EXAMPLE'],
    layoutExpectations: [...WALLET_VIEW_CHROME, { kind: 'hidden', selector: '.accountSelectorOpen' }]
  },
  {
    id: 'tray-account-requests-list-short-1.5',
    renderer: 'tray',
    state: 'account-requests-list',
    glideSide: 'left',
    workspaceOpen: true,
    scale: 1.5,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.requestClearAll',
    requiredControls: ['Back', 'Clear all requests'],
    requiredText: ['Requests', '3 requests', 'WORKSHOP.EXAMPLE', 'GARDEN.EXAMPLE'],
    layoutExpectations: [{ kind: 'hidden', selector: '.accountSelectorOpen' }]
  },
  {
    id: 'tray-account-permissions-full-1',
    renderer: 'tray',
    state: 'account-permissions',
    glideSide: 'left',
    workspaceOpen: true,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.permissionsLedgerView .revokeAccessButton',
    requiredControls: [
      'Back',
      'Revoke access',
      'Edit guardrail · Ethereum (0x1)',
      'Add guardrail · Ethereum (0x1)',
      'Revoke all app access'
    ],
    requiredText: [
      'Apps with access',
      'https://treasury.workshop.example',
      'Local treasury app',
      'Website',
      'Native app',
      'Guardrail active',
      'No guardrail'
    ],
    layoutExpectations: [
      { kind: 'hidden', selector: '.accountSelectorOpen' },
      {
        kind: 'computed-style',
        selector: '#panel',
        property: 'backgroundBlendMode',
        value: 'overlay, normal, normal, normal'
      },
      { kind: 'computed-style', selector: '.moduleMainPermissions', property: 'display', value: 'grid' },
      { kind: 'size', selector: '.permissionsLedgerView .revokeAccessButton', width: 68, height: 44 },
      { kind: 'size', selector: '.permissionsLedgerView .dappGuardrailManage', height: 64 }
    ]
  },
  {
    id: 'tray-account-permissions-short-1.5',
    renderer: 'tray',
    state: 'account-permissions',
    glideSide: 'left',
    workspaceOpen: true,
    scale: 1.5,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.permissionsLedgerView .revokeAccessButton',
    requiredControls: [
      'Back',
      'Revoke access',
      'Edit guardrail · Ethereum (0x1)',
      'Add guardrail · Ethereum (0x1)',
      'Revoke all app access'
    ],
    requiredText: [
      'Apps with access',
      'https://treasury.workshop.example',
      'Local treasury app',
      'Website',
      'Native app'
    ],
    layoutExpectations: [
      { kind: 'hidden', selector: '.accountSelectorOpen' },
      {
        kind: 'computed-style',
        selector: '#panel',
        property: 'backgroundBlendMode',
        value: 'overlay, normal, normal, normal'
      },
      { kind: 'computed-style', selector: '.moduleMainPermissions', property: 'display', value: 'grid' },
      { kind: 'size', selector: '.permissionsLedgerView .revokeAccessButton', width: 68, height: 44 },
      { kind: 'size', selector: '.permissionsLedgerView .dappGuardrailManage', height: 64 }
    ]
  },
  ...[
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].flatMap(([geometry, logicalHeight]) => [
    {
      id: `tray-account-signing-queue-${geometry}-1`,
      renderer: 'tray',
      state: 'account-signing-queue',
      scale: 1,
      logicalWidth: 620,
      logicalHeight,
      ready: '.requestQueueStatus',
      requiredControls: ['Back', 'Clear all requests'],
      requiredText: [
        '3 pending signatures · oldest first',
        'Current · 1 of 3',
        'Queued · 2 of 3',
        'Queued · 3 of 3'
      ],
      layoutExpectations: [
        { kind: 'hidden', selector: '.accountSelectorOpen' },
        ...(geometry === 'full' ? [{ kind: 'scroll-fits', selector: '.requestViewScroll' }] : [])
      ]
    },
    {
      id: `tray-transaction-signing-queue-review-${geometry}-1`,
      renderer: 'tray',
      state: 'transaction-signing-queue-review',
      scale: 1,
      logicalWidth: 620,
      logicalHeight,
      ready: '.transactionReviewQueueContext',
      requiredText: ['3 pending signatures', 'Current request 1 of 3 · oldest pending'],
      layoutExpectations: [{ kind: 'hidden', selector: '.accountSelectorOpen' }]
    }
  ]),
  ...[
    ['full', FULL_SHELL_HEIGHT],
    ['short', SHORT_SHELL_HEIGHT]
  ].flatMap(([geometry, logicalHeight]) =>
    RPC_WARNING_SCENARIOS.map(({ variant, title, message, confirmLabel }) => ({
      id: `tray-rpc-warning-${variant}-${geometry}-1`,
      renderer: 'tray',
      state: 'transaction-rpc-warning',
      variant,
      scale: 1,
      logicalWidth: 620,
      logicalHeight,
      ready: '.requestApproveTransaction .requestDecline:not(:disabled)',
      requiredControls: [
        'Decline',
        confirmLabel === 'Proceed'
          ? 'Accept simulation risk'
          : confirmLabel === 'Proceed Anyway'
            ? 'Accept proxy changes'
            : confirmLabel
      ],
      requiredText: [title, message],
      layoutExpectations: [
        { kind: 'hidden', selector: '.accountSelectorOpen' },
        { kind: 'viewport-bottom', selector: '.signingDecisionShelf' },
        ...(variant === 'broad-token-approval'
          ? [{ kind: 'text-unclipped', selector: '.approveTransactionWarningMessage' }]
          : [])
      ]
    }))
  ),
  {
    id: 'tray-rpc-warning-revert-hover-full-1',
    renderer: 'tray',
    state: 'transaction-rpc-warning',
    variant: 'revert',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.requestDecline:not(:disabled)',
    action: { type: 'hoverText', text: 'Sign anyway' },
    requiredControls: ['Decline', 'Sign anyway'],
    requiredText: ['RPC reports a revert', 'Your configured RPC reports that this transaction will revert.'],
    layoutExpectations: [{ kind: 'viewport-bottom', selector: '.signingDecisionShelf' }]
  },
  {
    id: 'tray-rpc-warning-revert-confirmed-full-1',
    renderer: 'tray',
    state: 'transaction-rpc-warning',
    variant: 'revert',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.requestSign:not(:disabled)',
    action: {
      type: 'confirmRequestWarning',
      text: 'Sign anyway',
      requestId: 'qualification-rpc-warning-revert'
    },
    requiredText: ['Signing with', 'Accepted', 'Decline', 'Sign transaction'],
    layoutExpectations: [
      { kind: 'viewport-bottom', selector: '.signingDecisionShelf' },
      {
        kind: 'computed-style',
        selector: '.signingDecisionShelf',
        property: 'animationName',
        value: 'none'
      },
      {
        kind: 'computed-style',
        selector: '.requestApproveTransaction',
        property: 'animationName',
        value: 'none'
      },
      {
        kind: 'computed-style',
        selector: '.footerModule',
        property: 'transitionDuration',
        value: '0s'
      },
      {
        kind: 'computed-style',
        selector: '.accountViewRequest',
        property: 'transitionDuration',
        value: '0s'
      },
      {
        kind: 'computed-style',
        selector: '.requestApproveTransaction .requestDeclineButton',
        property: 'color',
        value: 'rgb(242, 244, 239)'
      }
    ]
  },
  {
    id: 'tray-transaction-safety-unavailable-short-1',
    renderer: 'tray',
    state: 'transaction-safety-unavailable',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.requestApproveRecoverable',
    requiredControls: ['Close request', 'Recheck'],
    requiredText: ['Safety check unavailable', 'Nothing signed or sent.']
  },
  {
    id: 'tray-transaction-funding-unavailable-short-1',
    renderer: 'tray',
    state: 'transaction-funding-unavailable',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.requestApproveRecoverable',
    action: { type: 'clickText', text: 'Recheck' },
    requiredControls: ['Close request', 'Recheck'],
    requiredText: ['Still unavailable', 'Balance or fee data unavailable. Nothing signed.']
  },
  {
    id: 'tray-account-activity-full-1',
    renderer: 'tray',
    state: 'account-activity',
    glideSide: 'left',
    workspaceOpen: true,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.activityModuleExpanded',
    requiredControls: [
      'Back',
      'All',
      'Transactions',
      'Signatures',
      'Connections',
      'Clear activity for all accounts'
    ],
    requiredText: ['Transaction', 'Typed-data signature', 'Account access', 'Ethereum'],
    layoutExpectations: [
      ...WALLET_VIEW_CHROME,
      { kind: 'hidden', selector: '.accountSelectorOpen' },
      { kind: 'full-width', selector: '.activityFilters', container: '.accountViewMain', inset: 12 },
      { kind: 'full-width', selector: '.activityList', container: '.accountViewMain', inset: 12 }
    ]
  },
  {
    id: 'tray-account-activity-short-1.5',
    renderer: 'tray',
    state: 'account-activity',
    glideSide: 'left',
    workspaceOpen: true,
    scale: 1.5,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.activityModuleExpanded',
    requiredControls: [
      'Back',
      'All',
      'Transactions',
      'Signatures',
      'Connections',
      'Clear activity for all accounts'
    ],
    requiredText: ['Transaction', 'Typed-data signature', 'Account access', 'Ethereum'],
    layoutExpectations: [{ kind: 'hidden', selector: '.accountSelectorOpen' }]
  },
  {
    id: 'tray-account-activity-history-short-1',
    renderer: 'tray',
    state: 'account-activity',
    historyLookup: 'activity',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.accountHistoryLookup',
    action: {
      type: 'sequence',
      steps: [
        { type: 'clickText', text: 'Find earlier activity' },
        { type: 'clickText', text: 'Scan recent blocks' }
      ]
    },
    requiredControls: ['Find earlier activity', 'Retry scan', 'Scan older blocks'],
    requiredText: ['Internal calls require traces.', 'Blocks 26–45', 'Partial results.', '10 blocks checked.']
  },
  {
    id: 'tray-account-activity-clear-full-1',
    renderer: 'tray',
    state: 'account-activity',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: { type: 'clickText', text: 'Clear activity for all accounts' },
    ready: '[role="alertdialog"]',
    requiredControls: ['Cancel', 'Clear activity for all accounts'],
    requiredText: [
      'Clear activity for all accounts?',
      'Also resets prior-use and lookalike address memory. Pending activity may reappear.'
    ]
  },
  {
    id: 'tray-account-activity-lifecycle-full-1',
    renderer: 'tray',
    state: 'account-activity-lifecycle',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.activityModuleExpanded',
    requiredText: [
      'Submitted',
      'Confirming',
      'Reorg detected',
      'Replaced',
      'Monitoring stopped',
      'Clearance not verified',
      'Delegation removed'
    ]
  },
  {
    id: 'tray-account-activity-detail-full-1',
    renderer: 'tray',
    state: 'account-activity-detail',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.activityDetailActionsEvidence',
    requiredControls: ['Back', 'Copy hash', 'View on explorer'],
    requiredText: [
      'Activity detail',
      'Transaction',
      'Confirmed',
      'workshop.example',
      'Ethereum',
      'Details',
      'Action',
      'Contract call',
      'withdraw(uint256,address,address)',
      'Asset changes',
      'Received',
      '5 USDC',
      'On-chain',
      'Nonce',
      'Block',
      'Succeeded'
    ],
    layoutExpectations: [
      { kind: 'hidden', selector: '.accountSelectorOpen' },
      {
        kind: 'full-width',
        selector: '.activityDetail',
        container: '.activityModuleExpanded',
        excludeScrollbar: true
      },
      ...ACTIVITY_DETAIL_CARD_ALIGNMENT,
      { kind: 'text-unclipped', selector: '.activityDetailMethod dd' }
    ]
  },
  {
    id: 'tray-account-activity-detail-short-1.5',
    renderer: 'tray',
    state: 'account-activity-detail',
    scale: 1.5,
    logicalWidth: 620,
    logicalHeight: SHORT_SHELL_HEIGHT,
    ready: '.activityDetailActionsEvidence',
    requiredControls: ['Back', 'Copy hash', 'View on explorer'],
    requiredText: [
      'Activity detail',
      'Transaction',
      'Details',
      'Action',
      'Contract call',
      'On-chain',
      'Succeeded'
    ],
    layoutExpectations: [
      { kind: 'hidden', selector: '.accountSelectorOpen' },
      ...ACTIVITY_DETAIL_CARD_ALIGNMENT,
      { kind: 'text-unclipped', selector: '.activityDetailMethod dd' }
    ]
  },
  {
    id: 'tray-account-activity-detail-retained-full-1',
    renderer: 'tray',
    state: 'account-activity-detail-retained',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.activityDetailActionsEvidence',
    requiredControls: ['Back', 'Copy hash', 'View on explorer'],
    requiredText: [
      'Activity detail',
      'Transaction',
      'Confirmed',
      'Details',
      'Action',
      'Contract call',
      'withdraw(uint256,address,address)',
      'Asset changes',
      'Received',
      '5 USDC',
      'On-chain',
      'Transaction hash'
    ],
    layoutExpectations: [
      { kind: 'hidden', selector: '.accountSelectorOpen' },
      ...ACTIVITY_DETAIL_CARD_ALIGNMENT,
      { kind: 'text-unclipped', selector: '.activityDetailMethod dd' }
    ]
  },
  {
    id: 'tray-account-activity-detail-fallback-full-1',
    renderer: 'tray',
    state: 'account-activity-detail-fallback',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.activityDetailUnavailable',
    requiredControls: ['Back'],
    requiredText: ['Activity detail', 'Transaction', 'Details', 'On-chain evidence unavailable.'],
    layoutExpectations: [
      ...ACTIVITY_DETAIL_CARD_ALIGNMENT,
      {
        kind: 'full-width',
        selector: '.activityDetailUnavailable',
        container: '.activityDetail'
      }
    ]
  },
  {
    id: 'tray-account-activity-detail-signature-full-1',
    renderer: 'tray',
    state: 'account-activity-detail-signature',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.activityDetail',
    requiredControls: ['Back'],
    requiredText: [
      'Activity detail',
      'Typed-data signature',
      'Completed',
      'garden.example',
      'Ethereum',
      'Details'
    ],
    layoutExpectations: ACTIVITY_DETAIL_CARD_ALIGNMENT
  },
  {
    id: 'tray-account-activity-detail-wallet-calls-full-1',
    renderer: 'tray',
    state: 'account-activity-detail-wallet-calls',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.activityDetailActionsEvidence',
    requiredControls: [
      'Back',
      'Copy transaction 1 hash',
      'View transaction 1 on explorer',
      'Copy transaction 2 hash',
      'View transaction 2 on explorer',
      'Copy transaction 3 hash'
    ],
    requiredText: [
      'Activity detail',
      'Wallet Calls batch',
      'Failed',
      'Details',
      'Actions',
      'Contract call',
      'transfer(address,uint256)',
      '42 USDC',
      'Some transaction actions are unavailable',
      'Batch',
      'Calls',
      'Submitted',
      'Confirmed',
      'Reverted',
      'Transaction 1',
      'Transaction 2',
      'Transaction 3'
    ],
    layoutExpectations: ACTIVITY_DETAIL_CARD_ALIGNMENT
  },
  {
    id: 'tray-native-pairing-full-1',
    renderer: 'tray',
    state: 'native-pairing',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '[role="dialog"][aria-labelledby="wren-notify-title"]',
    expectedInitialFocus: 'Not now',
    requiredControls: ['Copy full connection ID', 'Not now', 'Codes match, connect'],
    requiredText: ['Allow local app to connect?', 'Compare with the code in your local app.', 'Connection ID']
  },
  {
    id: 'tray-account-ledger-bottom-full-1',
    renderer: 'tray',
    state: 'account-ledger',
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.settingsPreviewActions',
    requiredControls: ['View all activity', 'Rename account', 'Remove account'],
    requiredText: ['APPS WITH ACCESS', 'Signer', 'Rename account', 'Remove account'],
    captureScroll: 'bottom',
    captureScrollSelector: '.accountMainScroll',
    layoutExpectations: [
      {
        kind: 'computed-style',
        selector: '.accountMainPerch .balancesPreview .signerBalanceTotal',
        property: 'paddingTop',
        value: '8px'
      },
      {
        kind: 'computed-style',
        selector: '.activityContinuation',
        property: 'marginBottom',
        value: '8px'
      },
      { kind: 'size', selector: '.connectedAppsList .revokeAccessButton', height: 44 },
      {
        kind: 'computed-style',
        selector: '.connectedAppsList .revokeAccessButton',
        property: 'boxShadow',
        value: 'none'
      },
      {
        kind: 'computed-style',
        selector: '.connectedAppsList .signerPermissionIdentity',
        property: 'alignContent',
        value: 'center'
      },
      {
        kind: 'aligned-left',
        selector: '.accountModule-permissions .connectedAppMark',
        with: '.accountModule-activity .activityMark'
      },
      {
        kind: 'aligned-left',
        selector: '.accountModule-permissions .signerPermissionIdentity',
        with: '.accountModule-activity .activityIdentity'
      },
      {
        kind: 'aligned-left',
        selector: '.accountLedgerLabel > span:first-child',
        with: '.accountModule-activity .activityMark'
      },
      {
        kind: 'aligned-left',
        selector: '.accountLedgerLabel > span:last-child',
        with: '.accountModule-activity .activityIdentity'
      },
      {
        kind: 'computed-style',
        selector: '.accountLedgerLabel',
        property: 'display',
        value: 'grid'
      },
      {
        kind: 'computed-style',
        selector: '.accountLedgerLabel, .signerPreviewRow .moduleItemSignerType, .signerPreviewStatus',
        property: 'lineHeight',
        value: '18px'
      },
      {
        kind: 'computed-style',
        selector: '.signerPreviewRow .moduleItemIcon',
        property: 'display',
        value: 'flex'
      },
      { kind: 'size', selector: '.signerPreviewRow .moduleItemIcon', height: 18 },
      {
        kind: 'size',
        selector: '.signerPreviewVerify',
        width: 44,
        height: 44
      },
      {
        kind: 'size',
        selector: '.accountLedgerLabel svg, .signerPreviewRow .moduleItemIcon svg',
        width: 16,
        height: 16
      },
      { kind: 'size', selector: '.signerPreviewVerify svg', width: 20, height: 20 },
      { kind: 'size', selector: '.permissionsModuleHeader', height: 36 },
      { kind: 'size', selector: '.connectedAppsList .signerPermission', height: 44 }
    ]
  },
  {
    id: 'tray-account-ledger-no-requests-full-1',
    renderer: 'tray',
    state: 'account-ledger',
    requestsAbsent: true,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.settingsPreviewActions',
    requiredText: ['Ethereum', 'BALANCES', 'APPS WITH ACCESS']
  },
  {
    id: 'tray-account-ledger-empty-activity-full-1',
    renderer: 'tray',
    state: 'account-ledger',
    activityEmpty: true,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.activityModuleEmpty',
    captureScroll: 'target',
    captureScrollSelector: '.accountModule-activity',
    requiredText: ['ACTIVITY', 'No activity yet', 'Completed wallet requests will appear here'],
    layoutExpectations: [
      { kind: 'size', selector: '.accountModule-activity', height: 244 },
      { kind: 'size', selector: '.activityModuleEmpty .moduleHeader', height: 36 },
      { kind: 'size', selector: '.activityEmptyArt', height: 84 },
      { kind: 'computed-style', selector: '.activityEmpty', property: 'gap', value: '3px' },
      {
        kind: 'computed-style',
        selector: '.activityEmpty span',
        property: 'lineHeight',
        value: '18px'
      },
      { kind: 'computed-style', selector: '.settingsPreviewActions', property: 'display', value: 'grid' },
      {
        kind: 'computed-style',
        selector: '.accountModule-settings .accountModuleCard',
        property: 'borderTopWidth',
        value: '0px'
      },
      {
        kind: 'computed-style',
        selector: '.accountModule-settings .accountModuleCard',
        property: 'boxShadow',
        value: 'none'
      },
      { kind: 'size', selector: '.settingsPreviewRename', height: 44 },
      { kind: 'size', selector: '.settingsPreviewRemove', height: 44 }
    ]
  },
  ...[166, 224, 282, 340].map((height, index) => ({
    id: `tray-account-ledger-${index + 1}-activity-full-1`,
    renderer: 'tray',
    state: 'account-ledger',
    activityCount: index + 1,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.activityContinuation',
    captureScroll: 'target',
    captureScrollSelector: '.accountModule-activity',
    requiredControls: ['View all activity'],
    layoutExpectations: [{ kind: 'size', selector: '.accountModule-activity', height }]
  })),
  {
    id: 'tray-account-removal-confirm-full-1',
    renderer: 'tray',
    state: 'account-ledger',
    settingsHeight: 192,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    action: { type: 'clickText', text: 'Remove account' },
    ready: '[role="alertdialog"]',
    requiredControls: ['Cancel', 'Confirm removal'],
    requiredText: ['Remove Workshop Software Account With A Long Name?', 'Cancel', 'Confirm removal'],
    captureScroll: 'bottom',
    captureScrollSelector: '.accountMainScroll'
  },
  {
    id: 'tray-account-rename-expanded-full-1',
    renderer: 'tray',
    state: 'account-ledger',
    expandedAccountSettings: true,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.accountSettingsExpandedView #wren-account-name',
    action: { type: 'inputLabel', label: 'Account name', value: 'Treasury account' },
    expectedInitialFocus: 'Account name',
    requiredControls: ['Back', 'Account name', 'Save name'],
    requiredText: ['Account settings', 'Account', 'Address'],
    layoutExpectations: [
      ...WALLET_VIEW_CHROME,
      {
        kind: 'computed-style',
        selector: '#panel',
        property: 'backgroundBlendMode',
        value: 'overlay, normal, normal, normal'
      },
      {
        kind: 'computed-style',
        selector: '.accountViewBack',
        property: 'top',
        value: '12px'
      },
      {
        kind: 'computed-style',
        selector: '.accountViewBack',
        property: 'left',
        value: '12px'
      },
      {
        kind: 'full-width',
        selector: '.accountSettingsEditor',
        container: '.accountSettingsExpandedView',
        inset: 20
      }
    ]
  },
  {
    id: 'tray-account-local-name-with-ens-full-1',
    renderer: 'tray',
    state: 'account-ledger',
    localNameWithENS: true,
    scale: 1,
    logicalWidth: 620,
    logicalHeight: FULL_SHELL_HEIGHT,
    ready: '.accountSwitcherBar',
    requiredText: ['Workshop Software Account With A Long Name', 'workshop.eth']
  }
]

const scenarioMatrix = ({ includeReview = false } = {}) => {
  const scenarios = [
    ...INTERFACE_SCALES.flatMap((scale) => [
      {
        id: `tray-empty-full-${scale}`,
        renderer: 'tray',
        state: 'empty',
        scale,
        logicalWidth: 620,
        logicalHeight: FULL_SHELL_HEIGHT,
        ready: '.accountSelectorEmpty'
      },
      {
        id: `tray-empty-short-${scale}`,
        renderer: 'tray',
        state: 'empty',
        scale,
        logicalWidth: 620,
        logicalHeight: SHORT_SHELL_HEIGHT,
        ready: '.accountSelectorEmpty'
      },
      {
        id: `tray-account-empty-perch-full-${scale}`,
        renderer: 'tray',
        state: 'account-empty-perch',
        scale,
        logicalWidth: 620,
        logicalHeight: FULL_SHELL_HEIGHT,
        ready: '.signerPreviewRow',
        requiredControls: ['Send', 'Open signer details'],
        requiredText: ['Signer']
      },
      ...(scale === 1
        ? [
            {
              id: 'tray-signature-permit-review-full-1',
              renderer: 'tray',
              state: 'signature-permit-review',
              scale: 1,
              logicalWidth: 620,
              logicalHeight: FULL_SHELL_HEIGHT,
              ready: '.signingPermitReview',
              requiredControls: [
                'Back',
                'View raw permit data',
                'Edit permit amount',
                'Copy permit spender address',
                'Decline',
                'Sign approval'
              ],
              requiredText: [
                'Token approval',
                'Uniswap',
                'Allow token spending',
                'Signed data',
                'Adjust',
                'USDC',
                '2412',
                'Jan 1, 2100',
                'Sign approval'
              ],
              layoutExpectations: [
                ...WALLET_VIEW_CHROME,
                ...FOCUSED_WINDOW_SURFACE,
                { kind: 'text-unclipped', selector: '.signingDecisionSummary .signingReviewAddress' },
                { kind: 'contained', selector: '.signingPermitLimit', container: '.signingPermissionCard' }
              ]
            },
            {
              id: 'tray-signature-message-review-full-1',
              renderer: 'tray',
              state: 'signature-message-review',
              scale: 1,
              logicalWidth: 620,
              logicalHeight: FULL_SHELL_HEIGHT,
              ready: '.messageSigningReview',
              requiredControls: ['Back', 'Copy signing account address', 'Decline', 'Sign message'],
              requiredText: ['Sign a message', 'workshop.example', 'Review this exact message.'],
              layoutExpectations: [
                { kind: 'viewport-bottom', selector: '.signingDecisionShelf' },
                {
                  kind: 'computed-style',
                  selector: '.signMessageRaw',
                  property: 'fontSize',
                  value: '13px'
                }
              ]
            },
            {
              id: 'tray-signature-message-review-warnings-full-1',
              renderer: 'tray',
              state: 'signature-message-review',
              warnings: true,
              scale: 1,
              logicalWidth: 620,
              logicalHeight: FULL_SHELL_HEIGHT,
              ready: '.signingReviewAcknowledgement',
              requiredControls: ['Back', 'Copy signing account address', 'Accept warnings', 'Decline'],
              requiredText: [
                'Sign a message',
                'workshop.example',
                'Review this exact message.',
                'Message signature warnings'
              ],
              layoutExpectations: [
                { kind: 'viewport-bottom', selector: '.signingDecisionShelf' },
                {
                  kind: 'computed-style',
                  selector: '.signMessageRaw',
                  property: 'fontSize',
                  value: '13px'
                },
                {
                  kind: 'computed-style',
                  selector: '.signingReviewAcknowledgement .approveTransactionWarningBody',
                  property: 'display',
                  value: 'grid'
                }
              ]
            },
            {
              id: 'tray-signature-typed-data-review-full-1',
              renderer: 'tray',
              state: 'signature-typed-data-review',
              scale: 1,
              logicalWidth: 620,
              logicalHeight: FULL_SHELL_HEIGHT,
              ready: '.signingReview',
              requiredControls: ['Back', 'Decline', 'Sign message'],
              requiredText: ['Sign data', 'Qualification', 'Message:', 'workshop.example'],
              layoutExpectations: [{ kind: 'viewport-bottom', selector: '.signingDecisionShelf' }]
            },
            {
              id: 'tray-add-chain-review-full-1',
              renderer: 'tray',
              state: 'add-chain-review',
              scale: 1,
              logicalWidth: 620,
              logicalHeight: FULL_SHELL_HEIGHT,
              ready: '.lightweightRequest',
              requiredControls: ['Back', 'Copy proposed RPC endpoint', 'Decline', 'Review network'],
              requiredText: ['Add Base to Wren?', 'Base', '8453', 'https://mainnet.base.org'],
              layoutExpectations: [{ kind: 'viewport-bottom', selector: '.requestApproveLightweight' }]
            },
            {
              id: 'tray-add-token-review-full-1',
              renderer: 'tray',
              state: 'add-token-review',
              scale: 1,
              logicalWidth: 620,
              logicalHeight: FULL_SHELL_HEIGHT,
              ready: '.lightweightRequest',
              requiredControls: ['Back', 'Copy proposed token contract', 'Decline', 'Review token'],
              requiredText: ['Add USDC to your token list?', 'USD Coin · USDC', 'Ethereum · 1'],
              layoutExpectations: [{ kind: 'viewport-bottom', selector: '.requestApproveLightweight' }]
            },
            {
              id: 'dash-split-control-right-1',
              renderer: 'dash',
              state: 'control-center',
              glideSide: 'right',
              workspaceOpen: true,
              scale: 1,
              logicalWidth: 620,
              logicalHeight: FULL_SHELL_HEIGHT,
              ready: '.dashControlNavigation',
              requiredText: ['Control', 'Home', 'MORE TOOLS', 'BROWSER COMPANION', 'Support'],
              layoutExpectations: [{ kind: 'size', selector: '.commandHomeMark', width: 26, height: 26 }]
            },
            {
              id: 'tray-split-wallet-right-1',
              renderer: 'tray',
              state: 'account-ledger',
              glideSide: 'right',
              workspaceOpen: true,
              balanceArtwork: true,
              scale: 1,
              logicalWidth: 620,
              logicalHeight: FULL_SHELL_HEIGHT,
              ready: '.accountPortfolioCard',
              requiredText: ['KNOWN VALUE', 'Ethereum', 'BALANCES', 'ACTIVITY', 'Signer'],
              layoutExpectations: [
                {
                  kind: 'computed-style',
                  selector: '.accountPortfolioValue',
                  property: 'fontWeight',
                  value: '400'
                }
              ]
            }
          ]
        : []),
      {
        id: `dash-control-center-full-${scale}`,
        renderer: 'dash',
        state: 'control-center',
        scale,
        logicalWidth: 620,
        logicalHeight: FULL_SHELL_HEIGHT,
        ready: '.dashControlNavigation',
        layoutExpectations: [{ kind: 'size', selector: '.commandHomeMark', width: 26, height: 26 }]
      },
      {
        id: `dash-control-center-short-${scale}`,
        renderer: 'dash',
        state: 'control-center',
        scale,
        logicalWidth: 620,
        logicalHeight: SHORT_SHELL_HEIGHT,
        ready: '.dashControlNavigation',
        layoutExpectations: [{ kind: 'size', selector: '.commandHomeMark', width: 26, height: 26 }]
      },
      {
        id: `tray-account-home-full-${scale}`,
        renderer: 'tray',
        state: 'account-home',
        scale,
        logicalWidth: 620,
        logicalHeight: FULL_SHELL_HEIGHT,
        ready: '.chainMonitorPreview',
        requiredControls: [
          'Previous network from Ethereum',
          'Next network from Ethereum',
          'View Ethereum account on block explorer',
          'Show gas details for Ethereum'
        ],
        requiredText: ['Ethereum', '2', 'gwei', 'Details'],
        layoutExpectations: [
          {
            kind: 'computed-style',
            selector: '.accountSwitcherTrigger',
            property: 'borderTopWidth',
            value: '0px'
          },
          {
            kind: 'computed-style',
            selector: '.accountSwitcherTrigger',
            property: 'backgroundColor',
            value: 'rgba(0, 0, 0, 0)'
          },
          { kind: 'size', selector: '.accountPortfolioSend', width: 104, height: 44 }
        ]
      },
      {
        id: `tray-account-home-short-${scale}`,
        renderer: 'tray',
        state: 'account-home',
        scale,
        logicalWidth: 620,
        logicalHeight: SHORT_SHELL_HEIGHT,
        ready: '.chainMonitorPreview',
        requiredControls: [
          'Previous network from Ethereum',
          'Next network from Ethereum',
          'View Ethereum account on block explorer',
          'Show gas details for Ethereum'
        ],
        requiredText: ['Ethereum', '2', 'gwei', 'Details'],
        layoutExpectations: [
          {
            kind: 'computed-style',
            selector: '.accountSwitcherTrigger',
            property: 'borderTopWidth',
            value: '0px'
          },
          { kind: 'size', selector: '.accountPortfolioSend', width: 104, height: 44 }
        ]
      },
      ...[
        ['full', FULL_SHELL_HEIGHT],
        ['short', SHORT_SHELL_HEIGHT]
      ].map(([geometry, logicalHeight]) => ({
        id: `tray-account-balances-${geometry}-${scale}`,
        renderer: 'tray',
        state: 'account-balances',
        balanceArtwork: true,
        glideSide: 'left',
        workspaceOpen: true,
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: '.accountLedgerView',
        requiredControls: ['Back', 'Filter balances', 'Add token'],
        requiredText: ['Balances', 'Ether', 'Workshop token', 'Yearn WETH', 'Total'],
        layoutExpectations: [
          ...WALLET_VIEW_CHROME,
          { kind: 'hidden', selector: '.accountSelectorOpen' },
          { kind: 'edge-clearance', selector: '.balanceFilter', container: '.accountViewMain', inset: 12 },
          {
            kind: 'edge-clearance',
            selector: '.balancesExpandedLedger',
            container: '.accountViewMain',
            inset: 12
          },
          { kind: 'hidden', selector: '.balancesExpandedScroll > ._txMain' },
          { kind: 'size', selector: '.balancesAssetMark .assetMarkChain', width: 12, height: 12 },
          { kind: 'size', selector: '.balanceFilter .panelFilterIcon > svg', width: 15, height: 15 },
          { kind: 'size', selector: '.signerBalanceAddToken', height: 44 },
          {
            kind: 'computed-style',
            selector: '.balancesAssetMark .assetMarkGlyph',
            property: 'borderTopColor',
            value: 'rgba(0, 0, 0, 0)'
          },
          {
            kind: 'computed-style',
            selector: '.balancesAssetMark .assetMarkGlyph',
            property: 'backgroundColor',
            value: 'rgba(0, 0, 0, 0)'
          },
          ...(geometry === 'short' ? [{ kind: 'scroll-fits', selector: '.balancesExpandedScroll' }] : [])
        ]
      })),
      {
        id: `tray-transaction-submitted-full-${scale}`,
        renderer: 'tray',
        state: 'transaction-submitted',
        scale,
        logicalWidth: 620,
        logicalHeight: FULL_SHELL_HEIGHT,
        ready: '.txLifecycle',
        requiredControls: ['Cancel', 'Copy hash', 'Open explorer', 'Speed up'],
        requiredText: ['Transaction', 'Submitted', 'Tx hash', 'Confirmations', '0'],
        layoutExpectations: [
          {
            kind: 'computed-style',
            selector: '.txLifecycleSteps',
            property: 'display',
            value: 'grid'
          },
          {
            kind: 'computed-style',
            selector: '.txLifecycleFacts > div',
            property: 'display',
            value: 'flex'
          },
          { kind: 'text-unclipped', selector: '.txLifecycleFacts dd[title]' },
          { kind: 'viewport-bottom', selector: '.requestNoticeTransactionStatus' }
        ]
      },
      {
        id: `tray-transaction-confirming-full-${scale}`,
        renderer: 'tray',
        state: 'transaction-confirming',
        scale,
        logicalWidth: 620,
        logicalHeight: FULL_SHELL_HEIGHT,
        ready: '.txLifecycle',
        requiredControls: ['Copy hash', 'Open explorer'],
        requiredText: ['Confirming', 'Tx hash', 'Confirmations', '4'],
        layoutExpectations: [
          {
            kind: 'computed-style',
            selector: '.txLifecycleSteps',
            property: 'display',
            value: 'grid'
          },
          {
            kind: 'computed-style',
            selector: '.txLifecycleFacts > div',
            property: 'display',
            value: 'flex'
          },
          { kind: 'text-unclipped', selector: '.txLifecycleFacts dd[title]' },
          { kind: 'viewport-bottom', selector: '.requestNoticeTransactionStatus' }
        ]
      },
      {
        id: `tray-transaction-unconfirmed-full-${scale}`,
        renderer: 'tray',
        state: 'transaction-unconfirmed',
        scale,
        logicalWidth: 620,
        logicalHeight: FULL_SHELL_HEIGHT,
        ready: '.txLifecycle-warning',
        requiredControls: ['Copy hash', 'Open explorer'],
        requiredText: ['Broadcast unconfirmed', 'Expected tx hash', 'RPC acceptance', 'Unconfirmed'],
        layoutExpectations: [
          { kind: 'text-unclipped', selector: '.txLifecycleDetailVisible' },
          { kind: 'text-unclipped', selector: '.txLifecycleFacts dd[title]' },
          { kind: 'viewport-bottom', selector: '.requestNoticeTransactionStatus' }
        ]
      },
      {
        id: `tray-transaction-confirmed-full-${scale}`,
        renderer: 'tray',
        state: 'transaction-confirmed',
        scale,
        logicalWidth: 620,
        logicalHeight: FULL_SHELL_HEIGHT,
        ready: '.txLifecycle-success',
        requiredControls: ['Copy hash', 'Open explorer'],
        requiredText: ['Confirmed', 'Tx hash', 'Confirmations', '13'],
        layoutExpectations: [
          {
            kind: 'computed-style',
            selector: '.txLifecycleSteps',
            property: 'display',
            value: 'grid'
          },
          {
            kind: 'computed-style',
            selector: '.txLifecycleFacts > div',
            property: 'display',
            value: 'flex'
          },
          { kind: 'text-unclipped', selector: '.txLifecycleFacts dd[title]' },
          { kind: 'viewport-bottom', selector: '.requestNoticeTransactionStatus' }
        ]
      },
      {
        id: `dash-delegation-full-${scale}`,
        renderer: 'dash',
        state: 'delegation',
        scale,
        logicalWidth: 620,
        logicalHeight: FULL_SHELL_HEIGHT,
        action: { type: 'clickText', text: 'Delegation' },
        ready: '.delegationRevocationEligible',
        requiredControls: ['Revoke delegation'],
        requiredText: ['RPC-reported delegation target', 'Reported by configured RPC · eth_getCode']
      },
      {
        id: `dash-delegation-short-${scale}`,
        renderer: 'dash',
        state: 'delegation',
        scale,
        logicalWidth: 620,
        logicalHeight: SHORT_SHELL_HEIGHT,
        action: { type: 'clickText', text: 'Delegation' },
        ready: '.delegationRevocationEligible',
        requiredControls: ['Revoke delegation'],
        requiredText: ['RPC-reported delegation target', 'Reported by configured RPC · eth_getCode']
      },
      {
        id: `dash-tokens-full-${scale}`,
        renderer: 'dash',
        state: 'tokens',
        scale,
        logicalWidth: 620,
        logicalHeight: FULL_SHELL_HEIGHT,
        ready: '.customTokens',
        requiredControls: ['Add token'],
        requiredText: ['No custom tokens']
      },
      {
        id: `dash-tokens-short-${scale}`,
        renderer: 'dash',
        state: 'tokens',
        scale,
        logicalWidth: 620,
        logicalHeight: SHORT_SHELL_HEIGHT,
        ready: '.customTokens',
        requiredControls: ['Add token'],
        requiredText: ['No custom tokens']
      },
      {
        id: `dash-tokens-list-full-${scale}`,
        renderer: 'dash',
        state: 'tokens-list',
        scale,
        logicalWidth: 620,
        logicalHeight: FULL_SHELL_HEIGHT,
        ready: '.customTokensListItem',
        requiredControls: ['Add token', 'Expand yvWETH-1 token on chain 1'],
        requiredText: ['Yearn Wrapped Ether', 'yvWETH-1'],
        layoutExpectations: [
          { kind: 'size', selector: '.customTokensAssetMark .assetMarkGlyph', width: 30, height: 30 },
          {
            kind: 'computed-style',
            selector: '.customTokensAssetMark .assetMarkGlyph',
            property: 'borderTopColor',
            value: 'rgba(0, 0, 0, 0)'
          },
          {
            kind: 'computed-style',
            selector: '.customTokensAssetMark .assetMarkGlyph',
            property: 'backgroundColor',
            value: 'rgba(0, 0, 0, 0)'
          },
          { kind: 'size', selector: '.customTokensListItemExpand', width: 44, height: 44 }
        ]
      },
      {
        id: `dash-tokens-list-short-${scale}`,
        renderer: 'dash',
        state: 'tokens-list',
        scale,
        logicalWidth: 620,
        logicalHeight: SHORT_SHELL_HEIGHT,
        ready: '.customTokensListItem',
        requiredControls: ['Add token', 'Expand yvWETH-1 token on chain 1'],
        requiredText: ['Yearn Wrapped Ether', 'yvWETH-1'],
        layoutExpectations: [
          { kind: 'size', selector: '.customTokensAssetMark .assetMarkGlyph', width: 30, height: 30 },
          {
            kind: 'computed-style',
            selector: '.customTokensAssetMark .assetMarkGlyph',
            property: 'borderTopColor',
            value: 'rgba(0, 0, 0, 0)'
          },
          {
            kind: 'computed-style',
            selector: '.customTokensAssetMark .assetMarkGlyph',
            property: 'backgroundColor',
            value: 'rgba(0, 0, 0, 0)'
          },
          { kind: 'size', selector: '.customTokensListItemExpand', width: 44, height: 44 }
        ]
      },
      {
        id: `tray-revocation-review-full-${scale}`,
        renderer: 'tray',
        state: 'revocation-review',
        scale,
        logicalWidth: 620,
        logicalHeight: FULL_SHELL_HEIGHT,
        ready: '.eip7702RevokeRequest-review',
        requiredControls: ['Cancel', 'Revoke delegation', 'Adjust'],
        requiredText: ['Delegation evidence', 'Network fee', 'Ready to revoke'],
        layoutExpectations: [
          {
            kind: 'computed-style',
            selector: '.eip7702RevokeFeeRow > button',
            property: 'gridRowStart',
            value: '1'
          },
          {
            kind: 'size',
            selector: '.eip7702RevokeActions .requestActionContextIcon svg',
            width: 20,
            height: 20
          }
        ]
      },
      {
        id: `tray-revocation-review-short-${scale}`,
        renderer: 'tray',
        state: 'revocation-review',
        scale,
        logicalWidth: 620,
        logicalHeight: SHORT_SHELL_HEIGHT,
        ready: '.eip7702RevokeRequest-review',
        requiredControls: ['Cancel', 'Revoke delegation', 'Adjust'],
        requiredText: ['Delegation evidence', 'Network fee', 'Ready to revoke']
      },
      {
        id: `tray-revocation-monitor-full-${scale}`,
        renderer: 'tray',
        state: 'revocation-monitor',
        scale,
        logicalWidth: 620,
        logicalHeight: FULL_SHELL_HEIGHT,
        ready: '.eip7702StopMonitoringDialog',
        action: { type: 'clickText', text: 'Stop monitoring' },
        expectedInitialFocus: 'Keep monitoring',
        requiredControls: ['Keep monitoring', 'Stop monitoring'],
        requiredText: ['Submission status unclear', 'cannot cancel a transaction'],
        layoutExpectations: [
          { kind: 'text-unclipped', selector: '.eip7702StopMonitoringDialog .requestActionContextCopy' },
          { kind: 'viewport-bottom', selector: '.eip7702StopMonitoringDialog' }
        ]
      },
      {
        id: `tray-revocation-monitor-short-${scale}`,
        renderer: 'tray',
        state: 'revocation-monitor',
        scale,
        logicalWidth: 620,
        logicalHeight: SHORT_SHELL_HEIGHT,
        ready: '.eip7702StopMonitoringDialog',
        action: { type: 'clickText', text: 'Stop monitoring' },
        expectedInitialFocus: 'Keep monitoring',
        requiredControls: ['Keep monitoring', 'Stop monitoring'],
        requiredText: ['Submission status unclear', 'cannot cancel a transaction'],
        layoutExpectations: [
          { kind: 'text-unclipped', selector: '.eip7702StopMonitoringDialog .requestActionContextCopy' },
          { kind: 'viewport-bottom', selector: '.eip7702StopMonitoringDialog' }
        ]
      },
      {
        id: `onboard-intro-${scale}`,
        renderer: 'onboard',
        state: 'intro',
        scale,
        logicalWidth: 720,
        logicalHeight: 405,
        ready: 'button',
        requiredControls: ['Create wallet', 'Import wallet', 'Connect hardware wallet', 'Watch address'],
        requiredText: ['Meet Wren']
      }
    ]),
    {
      id: 'dash-contract-verification-evidence-capped-1.5',
      renderer: 'dash',
      state: 'contract-verification',
      scale: 1.5,
      logicalWidth: 530,
      logicalHeight: SHORT_SHELL_HEIGHT,
      action: {
        type: 'sequence',
        steps: [
          { type: 'selectLabel', label: 'Network', value: '10' },
          {
            type: 'inputLabel',
            label: 'Contract address',
            value: '0x6666666666666666666666666666666666666666'
          },
          { type: 'clickText', text: 'Choose artifact' },
          { type: 'clickText', text: 'Check source' },
          { type: 'clickCheckboxText', text: 'possible forwarding' }
        ]
      },
      ready: '.contractVerificationPublication',
      captureScroll: 'target',
      captureScrollSelector: '.contractVerificationPublication',
      requiredControls: ['Edit and recheck', 'Publish source'],
      requiredText: ['may forward them to Etherscan, Blockscout, or Routescan', 'Matched locally'],
      layoutExpectations: [
        { kind: 'stacked', selector: '.contractVerificationLedgerRow' },
        {
          kind: 'full-width',
          selector: '.contractVerificationActionShelf button',
          container: '.contractVerificationActionShelf',
          inset: 0
        }
      ]
    },
    {
      id: 'dash-control-center-capped-1.5',
      renderer: 'dash',
      state: 'control-center',
      scale: 1.5,
      logicalWidth: 530,
      logicalHeight: SHORT_SHELL_HEIGHT,
      ready: '.dashControlNavigation',
      layoutExpectations: [{ kind: 'size', selector: '.commandHomeMark', width: 26, height: 26 }]
    },
    {
      id: 'dash-delegation-capped-1.5',
      renderer: 'dash',
      state: 'delegation',
      scale: 1.5,
      logicalWidth: 530,
      logicalHeight: SHORT_SHELL_HEIGHT,
      action: { type: 'clickText', text: 'Delegation' },
      ready: '.delegationRevocationEligible',
      requiredControls: ['Revoke delegation'],
      requiredText: ['RPC-reported delegation target', 'Reported by configured RPC · eth_getCode'],
      layoutExpectations: [
        { kind: 'stacked', selector: '.delegationRevocationSelectors > label' },
        {
          kind: 'full-width',
          selector: '.delegationRevocationSelectors > label',
          container: '.delegationRevocationSelectors'
        },
        { kind: 'stacked', selector: '.delegationRevocationEligible > *' },
        {
          kind: 'full-width',
          selector: '.delegationRevocationEligible > button',
          container: '.delegationRevocationEligible'
        }
      ]
    },
    {
      id: 'tray-revocation-review-capped-1.5',
      renderer: 'tray',
      state: 'revocation-review',
      scale: 1.5,
      logicalWidth: 600,
      logicalHeight: SHORT_SHELL_HEIGHT,
      ready: '.eip7702RevokeRequest-review',
      requiredControls: ['Cancel', 'Revoke delegation', 'Adjust'],
      requiredText: ['Delegation evidence', 'Network fee'],
      layoutExpectations: [
        {
          kind: 'computed-style',
          selector: '.eip7702RevokeFeeRow > button',
          property: 'width',
          minimum: 44,
          maximum: 80
        },
        {
          kind: 'computed-style',
          selector: '.eip7702RevokeFeeRow > button',
          property: 'gridRowStart',
          value: '3'
        }
      ]
    }
  ]
  const defaultScenarios = [
    ...scenarios,
    ...INTERFACE_SCALES.flatMap((scale) =>
      [
        ['full', FULL_SHELL_HEIGHT],
        ['short', SHORT_SHELL_HEIGHT]
      ].map(([geometry, logicalHeight]) => ({
        id: `tray-account-approvals-${geometry}-${scale}`,
        renderer: 'tray',
        state: 'account-approvals',
        scale,
        logicalWidth: 620,
        logicalHeight,
        ready: '.tokenApprovalRow',
        requiredControls: [
          'Back',
          'Refresh',
          'Revoke TST approval',
          'Copy spender address',
          'About this list'
        ],
        approvalPresentationCheck: scale === 1 && geometry === 'full',
        requiredText: ['Approvals', '≈ 1 TST', 'Unavailable', 'Spender'],
        layoutExpectations: [
          { kind: 'text-unclipped', selector: '.tokenApprovalLimit' },
          { kind: 'text-unclipped', selector: '.tokenApprovalAddress' }
        ]
      }))
    ),
    ...[
      ['full', FULL_SHELL_HEIGHT, 1],
      ['short', SHORT_SHELL_HEIGHT, 1.5]
    ].map(([geometry, logicalHeight, scale]) => ({
      id: `tray-account-permit2-approvals-${geometry}-${scale}`,
      renderer: 'tray',
      state: 'account-approvals',
      approvalsPermit2: true,
      scale,
      logicalWidth: 620,
      logicalHeight,
      ready: '.tokenApprovalRow',
      requiredControls: ['Refresh', 'Copy spender address', 'Revoke Permit2 allowance'],
      requiredText: ['TST · Permit2', 'Expires', 'Token limit', '1.25 TST', 'App allowance', 'Unlimited'],
      layoutExpectations: [{ kind: 'text-unclipped', selector: '.tokenApprovalAddress' }]
    })),
    {
      id: 'tray-account-approvals-private-short-1.5',
      renderer: 'tray',
      state: 'account-approvals',
      approvalsPrivacy: true,
      approvalPresentationCheck: true,
      scale: 1.5,
      logicalWidth: 620,
      logicalHeight: SHORT_SHELL_HEIGHT,
      ready: '.tokenApprovalRow',
      requiredText: ['Amount hidden'],
      layoutExpectations: [{ kind: 'hidden', selector: '.tokenApprovalAmount' }]
    },
    {
      id: 'tray-account-approvals-history-short-1',
      renderer: 'tray',
      state: 'account-approvals',
      historyLookup: 'approvals',
      scale: 1,
      logicalWidth: 620,
      logicalHeight: SHORT_SHELL_HEIGHT,
      ready: '.accountHistoryLookup',
      action: {
        type: 'sequence',
        steps: [
          { type: 'clickText', text: 'Find older approvals' },
          {
            type: 'inputLabel',
            label: 'Token or NFT contract (optional)',
            value: '0x1111111111111111111111111111111111111111'
          },
          { type: 'clickText', text: 'Scan recent blocks' }
        ]
      },
      requiredControls: ['Find older approvals', 'Scan older blocks', 'Revoke NFT operator approval'],
      requiredText: ['Blocks 501–1,500', '2 approval events', 'NFT token approval', 'Current permission']
    },
    {
      id: 'tray-account-approvals-empty-full-1',
      renderer: 'tray',
      state: 'account-approvals',
      approvalsEmpty: true,
      scale: 1,
      logicalWidth: 620,
      logicalHeight: FULL_SHELL_HEIGHT,
      ready: '.tokenApprovalsEmpty',
      requiredText: ['No observed token approvals'],
      requiredControls: ['Back', 'Refresh', 'About this list']
    },
    ...INTERFACE_SCALES.flatMap((scale) =>
      ['full', 'short'].map((geometry) => ({
        id: `tray-permit2-authority-${geometry}-${scale}`,
        renderer: 'tray',
        state: 'signature-typed-data-review',
        authorityReview: 'permit2',
        scale,
        logicalWidth: 620,
        logicalHeight: geometry === 'full' ? FULL_SHELL_HEIGHT : SHORT_SHELL_HEIGHT,
        ready: '.signingPermissionRow',
        requiredControls: ['Back', 'Copy Permit2 spender address', 'Decline', 'Sign message'],
        requiredText: [
          'Authorize token spending',
          'TST',
          '1.000000000000000001',
          '42 base units',
          'Signed data'
        ],
        layoutExpectations: [
          ...WALLET_VIEW_CHROME,
          ...FOCUSED_WINDOW_SURFACE,
          { kind: 'viewport-bottom', selector: '.signingDecisionShelf' },
          { kind: 'text-unclipped', selector: '.signingPermissionRow strong' },
          {
            kind: 'contained',
            selector: '.signingPermissionRow:first-child .signingTokenAmountFormatted',
            container: '.accountViewScroll'
          }
        ]
      }))
    ),
    ...['full', 'short'].flatMap((geometry) =>
      [1, 1.5].map((scale) => ({
        id: `tray-erc3009-authority-${geometry}-${scale}`,
        renderer: 'tray',
        state: 'signature-typed-data-review',
        authorityReview: 'eip3009',
        scale,
        logicalWidth: 620,
        logicalHeight: geometry === 'full' ? FULL_SHELL_HEIGHT : SHORT_SHELL_HEIGHT,
        ready: '.signingTokenAmountFormatted',
        requiredText: ['Authorize token transfer', '1.000000000000000001 TST', 'Signed data'],
        requiredControls: ['Back', 'Copy recipient address', 'Decline', 'Sign message'],
        layoutExpectations: [
          { kind: 'contained', selector: '.signingTokenAmountFormatted', container: '.accountViewScroll' },
          { kind: 'text-unclipped', selector: '.signingReviewAddress' }
        ]
      }))
    ),
    {
      id: 'tray-erc3009-signed-data-short-1',
      renderer: 'tray',
      state: 'signature-typed-data-review',
      authorityReview: 'eip3009',
      scale: 1,
      logicalWidth: 620,
      logicalHeight: SHORT_SHELL_HEIGHT,
      action: { type: 'clickText', text: 'Signed data' },
      ready: '.signingRawDisclosure[open] .signingRawDisclosureBody',
      requiredControls: ['Decline', 'Sign message'],
      requiredText: ['Valid until', 'nonce', '0x' + 'ab'.repeat(32)],
      layoutExpectations: [
        { kind: 'contained', selector: '.signingAuthorizationAmount', container: '.signingPermissionCard' },
        { kind: 'computed-style', selector: '.accountViewScroll', property: 'overflowY', value: 'auto' },
        { kind: 'scroll-overflows', selector: '.accountViewScroll' },
        { kind: 'viewport-bottom', selector: '.signingDecisionShelf' }
      ]
    },
    {
      id: 'tray-erc3009-extra-domain-full-1',
      renderer: 'tray',
      state: 'signature-typed-data-review',
      authorityReview: 'eip3009-extra-domain',
      scale: 1,
      logicalWidth: 620,
      logicalHeight: FULL_SHELL_HEIGHT,
      ready: '.signingTokenAmountFormatted',
      requiredText: ['Domain', 'salt', 'Message: TransferWithAuthorization'],
      layoutExpectations: [{ kind: 'hidden', selector: '.signingRawDisclosureBody' }]
    },
    {
      id: 'tray-permit2-wrong-chain-full-1',
      renderer: 'tray',
      state: 'signature-typed-data-review',
      authorityReview: 'wrong-chain',
      scale: 1,
      logicalWidth: 620,
      logicalHeight: FULL_SHELL_HEIGHT,
      ready: '.signingPermissionRow',
      requiredControls: ['Back', 'Decline', 'Sign message'],
      requiredText: [
        'Domain chain 8453 does not match request chain 1.',
        '1000000000000000001',
        '1000000000000000001 base units'
      ],
      layoutExpectations: [{ kind: 'hidden', selector: '.signingTokenAmountFormatted' }]
    },
    ...['full', 'short'].map((geometry) => ({
      id: `tray-receive-${geometry}-1`,
      renderer: 'tray',
      state: 'account-home',
      scale: 1,
      logicalWidth: 620,
      logicalHeight: geometry === 'full' ? FULL_SHELL_HEIGHT : SHORT_SHELL_HEIGHT,
      action: { type: 'clickText', text: 'Receive' },
      ready: '.receivePanel',
      requiredControls: ['Copy address'],
      requiredText: ['Receive assets']
    })),
    {
      id: 'dash-network-details-full-1',
      renderer: 'dash',
      state: 'network-editor',
      scale: 1,
      logicalWidth: 620,
      logicalHeight: FULL_SHELL_HEIGHT,
      ready: '.networkEditor',
      requiredControls: ['Cancel', 'Save changes', 'RPC connections'],
      requiredText: ['Network name', 'Chain ID']
    },
    ...['dash', 'tray'].map((renderer) => ({
      id: `${renderer}-notify-open-external-short-1`,
      renderer,
      state: 'notify-open-external',
      scale: 1,
      logicalWidth: 620,
      logicalHeight: SHORT_SHELL_HEIGHT,
      ready: '.notifyInputProceed',
      requiredText: ['Open external link'],
      requiredControls: ['Cancel', 'Open link'],
      expectedInitialFocus: 'Cancel'
    })),
    {
      id: 'tray-wallet-calls-status-unavailable-full-1',
      renderer: 'tray',
      state: 'wallet-calls-status-unavailable',
      scale: 1,
      logicalWidth: 620,
      logicalHeight: FULL_SHELL_HEIGHT,
      ready: '.walletCallsStatusUnavailableActions',
      requiredText: ['Status unavailable'],
      requiredControls: ['Refresh', 'Close']
    },
    ...accountAccessReviewScenarios(),
    ...[
      {
        id: 'dash-earn-yvusd-watch-only-short-1',
        watchOnly: true,
        requiredText: ['Watch-only account']
      },
      {
        id: 'dash-earn-yvusd-withdraw-locked-short-1',
        ready: '.earnActions > button:disabled',
        requiredText: ['Start cooldown to withdraw'],
        requiredControls: ['Flexible', 'Locked', 'Deposit', 'Start locked cooldown'],
        layoutExpectations: [
          { kind: 'hidden', selector: '.earnActions > button[aria-pressed="true"]' },
          { kind: 'hidden', selector: '.earnActionForm, .earnPrimaryAction' },
          { kind: 'contained', selector: '.earnSecondaryActions', container: '.earnDetailsContent' }
        ],
        action: {
          type: 'sequence',
          steps: [
            { type: 'clickText', text: 'Withdraw' },
            { type: 'clickSelector', selector: '.earnVariantGrid > button[aria-pressed="false"]' }
          ]
        }
      }
    ].map((scenario) => ({
      renderer: 'dash',
      state: 'earn-yvusd',
      variant: 'unlocked',
      scale: 1,
      logicalWidth: 620,
      logicalHeight: SHORT_SHELL_HEIGHT,
      ready: '.earnActions > button[aria-pressed="true"]:disabled',
      requiredControls: ['Flexible', 'Locked'],
      ...scenario
    })),
    ...sendComposerScenarios().filter(({ state }) => state === 'send-asset-picker')
  ]
  const selected = includeReview ? [...defaultScenarios, ...reviewScenarios()] : defaultScenarios
  if (includeReview) {
    for (const [size, logicalHeight] of [
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ]) {
      selected.push(
        {
          id: `dash-find-tokens-${size}-1`,
          renderer: 'dash',
          state: 'find-tokens',
          scale: 1,
          logicalWidth: 620,
          logicalHeight,
          action: { type: 'clickText', text: 'Find tokens' },
          ready: '.tokenDiscoveryMatch',
          requiredText: ['Find tokens', 'Incoming transfers seen by Wren', 'Demo receipt token'],
          requiredControls: ['Add RCT at 0x2222222222222222222222222222222222222222']
        },
        {
          id: `dash-find-tokens-alchemy-${size}-1`,
          renderer: 'dash',
          state: 'find-tokens',
          alchemyDiscovery: true,
          scale: 1,
          logicalWidth: 620,
          logicalHeight,
          action: {
            type: 'sequence',
            steps: [
              { type: 'selectLabel', label: 'Network', value: '8453' },
              { type: 'selectLabel', label: 'Look in', value: 'alchemy' },
              { type: 'inputLabel', label: 'Alchemy API key', value: 'qualification-alchemy-key' },
              { type: 'clickText', text: 'Save key' },
              { type: 'clickText', text: 'Look up tokens' }
            ]
          },
          ready: '.tokenDiscoveryMatch',
          requiredText: ['on Base with Alchemy.', 'Verified Base token', 'More tokens may be available.'],
          requiredControls: ['Load more', 'Add BASE at 0x2222222222222222222222222222222222222222']
        },
        {
          id: `dash-state-retry-${size}-1`,
          renderer: 'dash',
          state: 'control-center',
          initialStateError: true,
          scale: 1,
          logicalWidth: 620,
          logicalHeight,
          action: { type: 'clickText', text: 'Try again' },
          ready: '.dashControlShell',
          requiredText: ['MORE TOOLS', 'BROWSER COMPANION']
        },
        {
          id: `dash-state-unavailable-${size}-1`,
          renderer: 'dash',
          state: 'control-center',
          initialStateError: true,
          scale: 1,
          logicalWidth: 620,
          logicalHeight,
          ready: '.walletRecovery',
          requiredText: ['Dashboard view unavailable'],
          requiredControls: ['Try again', 'Reload dashboard'],
          layoutExpectations: [
            {
              kind: 'computed-style',
              selector: '.walletRecovery',
              property: 'color',
              value: 'rgb(242, 244, 239)'
            }
          ]
        }
      )
    }
    const tokenSearch = selected.find(({ id }) => id === 'dash-find-tokens-short-1')
    const alchemySearch = selected.find(({ id }) => id === 'dash-find-tokens-alchemy-short-1')
    selected.push({
      ...alchemySearch,
      id: 'dash-find-tokens-alchemy-expired-short-1',
      alchemyDiscovery: 'expired',
      action: {
        type: 'sequence',
        steps: [...alchemySearch.action.steps, { type: 'clickText', text: 'Load more' }]
      },
      ready: '.tokenDiscoveryActions',
      requiredText: ['This lookup expired. Start a new lookup.'],
      requiredControls: ['Look up tokens'],
      layoutExpectations: [{ kind: 'hidden', selector: '.tokenDiscoveryMatch' }]
    })
    selected.push({
      ...tokenSearch,
      id: 'dash-find-tokens-private-short-1',
      hideBalances: true,
      requiredText: [...tokenSearch.requiredText, '••••'],
      layoutExpectations: [{ kind: 'hidden', selector: '.tokenDiscoveryAmount' }]
    })
    const assetChanges = selected.find(({ id }) => id === 'tray-transaction-asset-changes-full-1')
    selected.push({
      ...assetChanges,
      id: 'tray-transaction-asset-changes-short-1',
      logicalHeight: SHORT_SHELL_HEIGHT
    })
  }
  if (includeReview) {
    const base = selected.find((scenario) => scenario.id === 'tray-account-activity-full-1')
    selected.push({
      ...base,
      id: 'tray-account-external-activity-full-1',
      externalActivity: true,
      requiredText: ['Token event', 'Approve', 'Deposit', 'Observed on Ethereum']
    })
  }
  if (includeReview) {
    for (const removing of [false, true]) {
      const base = selected.find((scenario) => scenario.id === 'dash-tokens-list-full-1')
      selected.push({
        ...base,
        id: removing ? 'dash-token-removal-full-1' : 'dash-token-expanded-full-1',
        action: {
          type: 'sequence',
          steps: [
            { type: 'clickText', text: 'Expand yvWETH-1 token on chain 1' },
            ...(removing ? [{ type: 'clickText', text: 'Remove token' }] : [])
          ]
        },
        requiredControls: removing
          ? ['Cancel', 'Remove token']
          : ['Edit yvWETH-1 token', 'Remove yvWETH-1 token'],
        layoutExpectations: []
      })
    }
  }
  if (includeReview) {
    for (const id of [
      'dash-network-add-full-1',
      'dash-network-editor-full-1',
      'dash-network-details-full-1',
      'dash-send-sweep-review-full-1'
    ]) {
      const base = selected.find((scenario) => scenario.id === id)
      if (base && !selected.some((scenario) => scenario.id === id.replace('-full-', '-short-')))
        selected.push({ ...base, id: id.replace('-full-', '-short-'), logicalHeight: SHORT_SHELL_HEIGHT })
    }
    const receive = selected.find((scenario) => scenario.id === 'tray-receive-short-1')
    for (const scale of [1.25, 1.5]) selected.push({ ...receive, id: 'tray-receive-short-' + scale, scale })
    selected.push({
      id: 'tray-account-guardrail-remove-confirm-short-1',
      renderer: 'tray',
      state: 'account-permissions',
      scale: 1,
      logicalWidth: 620,
      logicalHeight: SHORT_SHELL_HEIGHT,
      action: {
        type: 'sequence',
        steps: [
          { type: 'clickText', text: 'Edit guardrail · Ethereum (0x1)' },
          { type: 'clickText', text: 'Remove guardrail' }
        ]
      },
      ready: '.dappGuardrailConfirm',
      requiredText: ['Remove this guardrail?'],
      requiredControls: ['Cancel', 'Confirm remove']
    })
    for (const state of ['account-add-seed', 'account-add-watch']) {
      const base = selected.find((scenario) => scenario.state === state)
      for (const scale of [1, 1.25, 1.5])
        selected.push({
          ...base,
          id: 'dash-' + state + '-short-' + scale,
          logicalHeight: SHORT_SHELL_HEIGHT,
          scale
        })
    }
    const funding = selected.find((scenario) => scenario.id === 'tray-wallet-calls-funding-full-1')
    const permit = selected.find((scenario) => scenario.id === 'tray-signature-permit-review-full-1')
    selected.push(
      { ...permit, id: 'tray-signature-permit-review-short-1', logicalHeight: SHORT_SHELL_HEIGHT },
      {
        ...funding,
        id: 'tray-wallet-calls-funding-exact-short-1',
        logicalHeight: SHORT_SHELL_HEIGHT,
        action: { type: 'clickText', text: 'Exact amounts' },
        ready: '.fundingExactAmounts[aria-pressed="true"]'
      }
    )
    for (const variant of ['loading', 'unavailable', 'partial', 'empty', 'privacy'])
      selected.push({
        id: 'tray-portfolio-' + variant + '-full-1',
        renderer: 'tray',
        state: 'portfolio-review',
        portfolioVariant: variant,
        scale: 1,
        logicalWidth: 620,
        logicalHeight: FULL_SHELL_HEIGHT,
        ready:
          variant === 'loading'
            ? '.accountPortfolioCard[aria-busy="true"] .accountPortfolioSkeleton'
            : '.accountPortfolioCard',
        requiredControls: ['Send'],
        requiredText: {
          loading: ['PORTFOLIO BALANCE'],
          unavailable: ['PORTFOLIO BALANCE', '—'],
          partial: ['KNOWN VALUE', '$3,200.00'],
          empty: ['$0.00'],
          privacy: ['$••••']
        }[variant]
      })
    for (const product of ['direct', 'activity', 'cooldown']) {
      for (const geometry of ['full', 'short'])
        selected.push({
          id: `dash-earn-${product}-${geometry}-1`,
          renderer: 'dash',
          state: 'earn-extended',
          product,
          variant: product === 'direct' ? 'direct' : product === 'cooldown' ? 'locked' : 'unlocked',
          scale: 1,
          logicalWidth: 620,
          logicalHeight: geometry === 'full' ? FULL_SHELL_HEIGHT : SHORT_SHELL_HEIGHT,
          ready: product === 'activity' ? '.earnWorkflow' : '.earnDetails',
          requiredText:
            product === 'activity'
              ? ['Earn activity', 'Deposit into yvUSD']
              : product === 'direct'
                ? ['USDC vault', 'TVL']
                : ['Cooldown active'],
          requiredControls:
            product === 'activity'
              ? ['View transaction']
              : product === 'cooldown'
                ? ['Deposit', 'Cancel cooldown']
                : ['Deposit', 'Max'],
          layoutExpectations:
            product === 'activity' ? [] : [{ kind: 'viewport-bottom', selector: '.earnDetailActionShelf' }]
        })
    }
  }
  if (includeReview) {
    // Keep the catalog route in place to exercise the detail before navigation sync arrives.
    for (const [geometry, logicalHeight] of [
      ['full', FULL_SHELL_HEIGHT],
      ['short', SHORT_SHELL_HEIGHT]
    ]) {
      selected.push({
        id: `dash-earn-ybold-entry-${geometry}-1`,
        renderer: 'dash',
        state: 'earn-extended',
        product: 'ybold',
        scale: 1,
        logicalWidth: 620,
        logicalHeight,
        action: { type: 'clickText', text: 'View Staked yBOLD on Ethereum' },
        ready: '.earnDetails',
        requiredText: ['Staked yBOLD', 'Review Deposit'],
        layoutExpectations: [
          { kind: 'hidden', selector: '.dashControlNavigation' },
          { kind: 'viewport-bottom', selector: '.earnDetailActionShelf' },
          { kind: 'contained', selector: '.earnPrimaryAction', container: '.earnDetailActionShelf' }
        ]
      })
    }
    const cooldown = selected.find(({ id }) => id === 'dash-earn-cooldown-short-1')
    selected.push({
      ...cooldown,
      id: 'dash-earn-cooldown-deposit-short-1',
      action: { type: 'clickText', text: 'Deposit' },
      requiredControls: ['Deposit', 'Cancel cooldown', 'Max']
    })
    const contact = selected.find(({ id }) => id === 'dash-address-book-editor-short-1')
    selected.push({
      ...contact,
      id: 'dash-address-book-editor-bottom-short-1',
      captureScroll: 'bottom',
      captureScrollSelector: '.addressBookEditorScroll'
    })
  }
  if (includeReview) {
    for (const [geometry, scale, logicalHeight] of [
      ['full', 1, FULL_SHELL_HEIGHT],
      ['short', 1, SHORT_SHELL_HEIGHT],
      ['short', 1.5, SHORT_SHELL_HEIGHT]
    ]) {
      selected.push({
        id: `tray-transaction-fee-editor-${geometry}-${scale}`,
        renderer: 'tray',
        state: 'transaction-responsive',
        variant: 'method-unknown',
        scale,
        logicalWidth: 620,
        logicalHeight,
        action: { type: 'clickText', text: 'Adjust' },
        ready: '#panel:has(.signingReviewDetails[open] .txAdjustFeeInline input) .requestSign:not(:disabled)',
        expectedInitialFocus: 'Base Fee Cap (GWEI)',
        captureScroll: 'interaction',
        requiredControls: ['Decline', 'Sign transaction', 'Decrease nonce', 'Increase nonce'],
        requiredText: ['Advanced details', 'Network fee', 'Gas limit', 'Signing with'],
        layoutExpectations: [
          { kind: 'viewport-bottom', selector: '.signingDecisionShelf' },
          {
            kind: 'contained',
            selector: '.txAdjustFeeInline input[aria-label="Base Fee Cap (GWEI)"]',
            container: '.approveTransaction'
          }
        ]
      })
    }
    selected.push({
      id: 'tray-transaction-fee-draft-short-1',
      renderer: 'tray',
      state: 'transaction-responsive',
      variant: 'method-unknown',
      scale: 1,
      logicalWidth: 620,
      logicalHeight: SHORT_SHELL_HEIGHT,
      action: {
        type: 'sequence',
        delayMs: 150,
        steps: [
          { type: 'clickText', text: 'Adjust' },
          { type: 'inputLabel', label: 'Gas Limit (UNITS)', value: '' }
        ]
      },
      ready: '#panel:has(.signingDecisionShelf .requestSign:disabled) .requestDecline:not(:disabled)',
      requiredControls: ['Decline'],
      requiredText: ['Signing with', 'Sign transaction'],
      layoutExpectations: [
        { kind: 'viewport-bottom', selector: '.signingDecisionShelf' },
        { kind: 'input-value', selector: 'input[aria-label="Gas Limit (UNITS)"]', value: '' }
      ]
    })
    selected.push({
      id: 'tray-permit2-distinct-expirations-short-1.5',
      renderer: 'tray',
      state: 'signature-typed-data-review',
      authorityReview: 'different-expirations',
      scale: 1.5,
      logicalWidth: 620,
      logicalHeight: SHORT_SHELL_HEIGHT,
      ready: '.signingPermissionExpiration',
      requiredText: ['May 18, 2033', 'Jul 18, 2036', 'Sign by'],
      requiredControls: ['Decline', 'Sign message'],
      layoutExpectations: [
        {
          kind: 'hidden',
          selector: '.signingPermissionDates > div:first-child > [title="2000000000 Unix seconds"]'
        },
        {
          kind: 'contained',
          selector: '.signingPermissionRow:first-child .signingPermissionExpiration',
          container: '.signingPermissionRow:first-child'
        },
        {
          kind: 'contained',
          selector: '.signingPermissionRow:nth-child(2) .signingPermissionExpiration',
          container: '.signingPermissionRow:nth-child(2)'
        },
        { kind: 'viewport-bottom', selector: '.signingDecisionShelf' }
      ]
    })
    selected.push({
      id: 'tray-wallet-calls-details-short-1',
      renderer: 'tray',
      state: 'wallet-calls-review',
      scale: 1,
      logicalWidth: 620,
      logicalHeight: SHORT_SHELL_HEIGHT,
      action: { type: 'clickText', text: 'Call 1 details' },
      ready: '.walletCallsCalldata',
      requiredControls: ['Decline', 'Submit batch'],
      requiredText: ['Gas limit', 'Max rate', 'Calldata', 'Maximum fee', 'Maximum network fees'],
      layoutExpectations: [{ kind: 'viewport-bottom', selector: '.signingDecisionShelf' }]
    })
    selected.push({
      id: 'tray-wallet-calls-open-adjustment-short-1',
      renderer: 'tray',
      state: 'wallet-calls-review',
      scale: 1,
      logicalWidth: 620,
      logicalHeight: SHORT_SHELL_HEIGHT,
      action: { type: 'clickText', text: 'Adjust' },
      ready: '.walletCallsAdjust input[aria-label="Starting nonce"]',
      requiredControls: ['Cancel', 'Apply changes', 'Starting nonce'],
      requiredText: ['Batch settings', 'Nonce']
    })
  }
  if (includeReview) {
    for (const [geometry, scale, logicalHeight] of [
      ['full', 1, FULL_SHELL_HEIGHT],
      ['short', 1.5, SHORT_SHELL_HEIGHT]
    ]) {
      const base = selected.find((scenario) => scenario.id === 'tray-transaction-approval-full-1')
      selected.push({
        ...base,
        id: `tray-transaction-approval-named-${geometry}-${scale}`,
        scale,
        logicalHeight,
        namedSpender: true,
        requiredText: [...base.requiredText, 'SwapRouter', 'sourcify']
      })
    }
    for (const authority of ['permit2', 'erc3009']) {
      for (const geometry of ['full', 'short']) {
        for (const scale of [1, 1.5]) {
          const base = selected.find(
            (scenario) => scenario.id === `tray-${authority}-authority-${geometry}-${scale}`
          )
          selected.push({
            ...base,
            id: `tray-${authority}-rpc-metadata-${geometry}-${scale}`,
            rpcMetadata: true,
            requiredText:
              authority === 'permit2'
                ? ['USDC', '1.000001', 'USDT', '0.000042', 'SwapRouter', 'sourcify']
                : ['1.000001 USDC'],
            requiredControls: [...(base.requiredControls || [])]
          })
        }
      }
    }
  }
  const disclosures = includeReview
    ? [
        [
          'dash-inspector-result-full-1',
          ['Exact input', 'Transaction envelope', 'Simulation details', 'Evidence sources'],
          ['Copy calldata'],
          ['Calldata', 'Evidence sources']
        ],
        [
          'dash-earn-yvusd-unlocked-full-1',
          ['Vault details'],
          ['Deposit'],
          ['Variable APY', 'Yearn risk rating']
        ],
        [
          'dash-contract-verification-evidence-full-1',
          ['Runtime identity'],
          ['Edit and recheck'],
          ['Runtime code']
        ],
        [
          'dash-send-sweep-review-full-1',
          ['Token details'],
          ['Copy full token 1 address', 'Copy full token 1 amount'],
          ['100000000 base units']
        ],
        [
          'dash-send-max-review-full-1',
          ['Fee details'],
          ['Review transaction'],
          ['L1 data fee', 'Quote expires']
        ],
        [
          'dash-contract-verification-result-full-1',
          ['Submit directly to Etherscan'],
          ['Submit directly with API key'],
          ['Encoded constructor arguments']
        ],

        ['dash-add-token-details-full-1', [], ['Decimals', 'Logo URI'], []]
      ].map(([id, summaries, requiredControls, requiredText]) => {
        const base = selected.find((scenario) => scenario.id === id)
        if (!base) throw new Error(`Missing disclosure base: ${id}`)
        const steps = base.action ? (base.action.type === 'sequence' ? base.action.steps : [base.action]) : []
        return {
          ...base,
          id: `${id}-disclosed`,
          action: {
            type: 'sequence',
            delayMs: 100,
            steps: [...steps, ...summaries.map((text) => ({ type: 'clickText', text }))]
          },
          requiredControls,
          requiredText
        }
      })
    : []
  return [...selected, ...disclosures].map((scenario) => {
    const layout = [...(scenario.layoutExpectations || [])]
    if (scenario.state?.startsWith('account-add-') || scenario.state?.startsWith('account-create-')) {
      layout.push({
        kind: 'centered-horizontal',
        selector: '.addAccountItemTopTitle',
        container: '.dash',
        tolerance: 1
      })
    }
    if (scenario.id.includes('account-verify-phrase')) {
      layout.push({
        kind: 'centered-horizontal',
        selector: '.generatedWalletVerifyField .wrenInputGroup',
        container: '.generatedWalletVerifyField',
        tolerance: 1
      })
    }
    if (scenario.id.includes('account-create-private-key')) {
      layout.push({
        kind: 'computed-style',
        selector: '.generatedWalletFrameBody',
        property: 'scrollbarWidth',
        value: 'auto'
      })
    }
    if (scenario.id.includes('settings-recent-clear')) {
      layout.push({
        kind: 'centered-horizontal',
        selector: '.recentRecipientsDialog',
        container: '.recentRecipientsOverlay',
        tolerance: 1
      })
      layout.push({
        kind: 'contained',
        selector: '.recentRecipientsDialog',
        container: '.recentRecipientsOverlay'
      })
    }
    if (
      ['transaction-confirming', 'transaction-confirmed', 'transaction-submitted'].includes(scenario.state)
    ) {
      layout.push({
        kind: 'centered-horizontal',
        selector: '.txLifecycleStepMarker svg',
        container: '.txLifecycleStepMarker',
        tolerance: 0.5
      })
    }
    if (scenario.state === 'account-home') {
      layout.push({
        kind: 'contained',
        selector: '.accountPortfolioActions button',
        container: '.accountPortfolioCard'
      })
    }
    if (scenario.state === 'account-approvals' && !scenario.approvalsEmpty) {
      layout.push({
        kind: 'computed-style',
        selector: '.tokenApprovalRow > header',
        property: 'marginBottom',
        value: '16px'
      })
    }
    if (['tokens', 'tokens-list'].includes(scenario.state)) {
      layout.push({ kind: 'contained', selector: '.customTokensActionShelf', container: '.dash' })
    }
    if (scenario.state === 'account-add-seed') {
      layout.push({ kind: 'contained', selector: '.addAccountSecretShelf', container: '.dash' })
    }
    if (scenario.id.includes('dash-token-expanded') || scenario.id.includes('dash-token-removal')) {
      layout.push({
        kind: 'computed-style',
        selector: '.customTokensListItemExpanded',
        property: 'backgroundColor',
        value: 'rgba(0, 0, 0, 0)'
      })
    }

    if (['account-add-seed', 'account-add-watch'].includes(scenario.state)) {
      layout.push({
        kind: 'centered-horizontal',
        selector:
          '.addAccountItemOptionSetupFrame:not([aria-hidden="true"]) .addAccountItemOptionInput, .addAccountItemOptionSetupFrame:not([aria-hidden="true"]) .addAccountItemOptionTitle',
        container: '.dash',
        tolerance: 1
      })
    }
    if (['network-add', 'network-editor'].includes(scenario.state)) {
      layout.push({ kind: 'full-width', selector: '.networkEditorFooter', container: '.dash' })
    }
    if (scenario.id.includes('send-sweep-review')) {
      layout.push({ kind: 'contained', selector: '.sendSweepReviewContent', container: '.sendSweepReview' })
      layout.push({ kind: 'stacked', selector: '.sendSweepReviewContent, .sendSweepReviewActions' })
    }
    if (scenario.state === 'account-requests-summary') {
      layout.push({ kind: 'contained', selector: '.requestPreviewItem', container: '.accountModuleCard' })
    }
    if (scenario.id.includes('transaction-safety-unavailable')) {
      layout.push({ kind: 'contained', selector: '.requestActionButtons', container: '.footerModule' })
    }
    const shelfSelector =
      scenario.state === 'transaction-safety-unavailable' ||
      scenario.state === 'transaction-funding-unavailable'
        ? '.requestApproveRecoveryStatus'
        : scenario.state === 'wallet-calls-adjustment'
          ? '.walletCallsAdjustActions'
          : ['transaction-confirming', 'transaction-confirmed', 'transaction-submitted'].includes(
                scenario.state
              )
            ? '.requestNoticeTransactionStatus'
            : null
    if (shelfSelector) {
      layout.push({ kind: 'size', selector: shelfSelector, width: scenario.logicalWidth, height: 114 })
      layout.push({ kind: 'viewport-bottom', selector: shelfSelector })
    }
    if (scenario.state === 'address-book-editor') {
      layout.push({
        kind: 'computed-style',
        selector: '.dashMainScroll',
        property: 'overflowY',
        value: 'hidden'
      })
      layout.push({ kind: 'viewport-bottom', selector: '.addressBookActionShelf' })
      layout.push({ kind: 'stacked', selector: '.addressBookEditorScroll, .addressBookActionShelf' })
    }
    if (scenario.product === 'cooldown') {
      layout.push({
        kind: 'contained',
        selector: '.earnCooldownActions',
        container: '.earnDetailActionShelf'
      })
    }
    if (scenario.id.includes('notify-remove-network')) {
      layout.push({
        kind: 'centered-horizontal',
        selector: '.notifyCompactConfirmation',
        container: '.notify'
      })
    }
    return enforceRequestReviewChrome({ ...scenario, layoutExpectations: layout })
  })
}

const physicalSize = ({ logicalWidth, logicalHeight, scale }) => ({
  width: Math.round(logicalWidth * scale),
  height: Math.round(logicalHeight * scale)
})

module.exports = {
  COMPACT_TARGET_EXCEPTIONS,
  FULL_SHELL_HEIGHT,
  INTERFACE_SCALES,
  SHORT_SHELL_HEIGHT,
  physicalSize,
  scenarioMatrix
}
