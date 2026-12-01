import { EventEmitter } from 'events'
import log from 'electron-log'

import type { BigNumber } from 'bignumber.js'

interface Connection extends EventEmitter {
  send(payload: JSONRPCRequestPayload): Promise<unknown>
  chainId: string
}

interface SubscriptionMessage {
  type: 'eth_subscription'
  data: {
    subscription: string
    result: Block
  }
}

interface Block {
  number: string
  hash: string | null
  parentHash: string
  nonce: string | null
  sha3Uncles: string
  logsBloom: string | null
  transactionsRoot: string
  stateRoot: string
  miner: string
  difficulty: BigNumber
  totalDifficulty: BigNumber
  extraData: string
  size: number
  gasLimit: number
  gasUsed: number
  timestamp: number
  uncles: string[]
}

interface MonitorRun {
  nextUpdate: number
  latestHeadUpdate: number
  latestHealthUpdate: number
}

class BlockMonitor extends EventEmitter {
  private connection: Connection
  private subscriptionId: string
  private poller: NodeJS.Timeout | undefined
  private active: MonitorRun | undefined

  latestBlock: string

  constructor(connection: Connection) {
    super()

    this.start = this.start.bind(this)
    this.stop = this.stop.bind(this)
    this.handleMessage = this.handleMessage.bind(this)
    this.handleBlock = this.handleBlock.bind(this)
    this.getLatestBlock = this.getLatestBlock.bind(this)

    this.connection = connection
    this.subscriptionId = ''

    this.latestBlock = '0x0'

    this.connection.on('connect', this.start)
    this.connection.on('close', this.stop)
  }

  start() {
    if (this.active) return
    const active = { nextUpdate: 0, latestHeadUpdate: 0, latestHealthUpdate: 0 }
    this.active = active
    log.verbose(`%cStarting block updates for chain ${this.chainId}`, 'color: green')

    this.connection.on('message', this.handleMessage)

    // load the latest block first on connect, then start checking for new blocks
    this.getLatestBlock()

    this.connection
      .send({ id: 1, jsonrpc: '2.0', method: 'eth_subscribe', params: ['newHeads'] })
      .then((subId) => {
        if (this.active !== active) return
        if (typeof subId !== 'string') throw new Error('Received invalid block subscription id')
        this.subscriptionId = subId
      })
      .catch(() => {
        if (this.active !== active) return
        // subscriptions are not supported, poll for block changes instead
        this.clearSubscription()

        this.poller = setInterval(this.getLatestBlock, 15 * 1000)
      })
  }

  stop() {
    this.active = undefined
    log.verbose(`%cStopping block updates for chain ${this.chainId}`, 'color: red')

    this.clearSubscription()

    if (this.poller) {
      this.stopPoller()
    }
  }

  get chainId() {
    return parseInt(this.connection.chainId, 16)
  }

  private clearSubscription() {
    this.connection.off('message', this.handleMessage)
    this.subscriptionId = ''
  }

  private stopPoller() {
    clearInterval(<NodeJS.Timeout>this.poller)
    this.poller = undefined
  }

  private async getLatestBlock() {
    const active = this.active
    if (!active) return
    const update = ++active.nextUpdate

    let block: unknown
    try {
      block = await this.connection.send({
        id: 1,
        jsonrpc: '2.0',
        method: 'eth_getBlockByNumber',
        params: ['latest', false]
      })
    } catch (err) {
      this.handleError(active, update, `Could not load block for chain ${this.chainId}`, err)
      return
    }
    this.handleBlock(active, update, block)
  }

  private handleMessage(message: SubscriptionMessage) {
    const active = this.active
    if (active && message.type === 'eth_subscription' && message.data.subscription === this.subscriptionId) {
      this.handleBlock(active, ++active.nextUpdate, message.data.result)
    }
  }

  private handleBlock(active: MonitorRun, update: number, blockUpdate: unknown) {
    if (this.active !== active || update <= active.latestHeadUpdate) return

    const block = blockUpdate as Block | undefined
    if (
      !block ||
      typeof block.number !== 'string' ||
      !/^0x[0-9a-f]+$/i.test(block.number) ||
      !Number.isSafeInteger(Number(block.number))
    ) {
      return this.handleError(active, update, `Received invalid block on chain ${this.chainId}`)
    }

    log.debug(`%cReceived block ${parseInt(block.number)} for chain ${this.chainId}`, 'color: yellow', {
      latestBlock: parseInt(this.latestBlock)
    })

    active.latestHeadUpdate = update
    if (update > active.latestHealthUpdate) {
      active.latestHealthUpdate = update
      this.emit('status', 'connected')
    }

    if (block.number !== this.latestBlock) {
      this.latestBlock = block.number
      this.emit('data', block)
    }
  }

  private handleError(active: MonitorRun, update: number, ...args: unknown[]) {
    if (this.active !== active || update <= active.latestHealthUpdate) return

    active.latestHealthUpdate = update
    this.emit('status', 'degraded')
    log.error(...args)
  }
}

export default BlockMonitor
