import type { AppConfig } from "./config"

export interface AccountProfileFields {
  id?: string
  name?: string
  site?: "cn" | "intl"
}

export type AccountConfig = AppConfig & AccountProfileFields

export const ACCOUNTS_STORAGE_KEY = "aliyun_cdt_accounts_v1"
export const ACTIVE_CONFIG_STORAGE_KEY = "aliyun_cdt_monitor_config"

const ALL_WORDS = ["全部", "所有", "汇总", "all", "*"]
const INTL_WORDS = ["国际", "国际站", "国外", "海外", "intl", "international"]
const CN_WORDS = ["国内", "中国", "中国站", "cn", "china"]

function runtimeStorage(): typeof Storage | undefined {
  return typeof Storage !== "undefined" ? Storage : undefined
}

function parse(value: unknown): unknown {
  if (typeof value !== "string") return value
  try { return JSON.parse(value) } catch { return null }
}

function ready(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false
  const item = value as Record<string, unknown>
  return typeof item.accessKeyId === "string" && item.accessKeyId.trim() !== ""
    && typeof item.accessKeySecret === "string" && item.accessKeySecret.trim() !== ""
    && typeof item.ecsInstanceId === "string" && item.ecsInstanceId.trim() !== ""
}

function normalizeProfile(value: Record<string, unknown>, defaults: AppConfig, fallbackId: string): AccountConfig {
  const merged = { ...defaults, ...value } as AccountConfig
  return {
    ...merged,
    id: typeof value.id === "string" && value.id.trim() ? value.id.trim() : fallbackId,
    name: typeof value.name === "string" ? value.name.trim() : "",
    site: value.site === "intl" ? "intl" : "cn"
  }
}

/** Stable account identity for cache keys; thresholds/name/site changes do not invalidate samples. */
export function accountStorageId(config: Pick<AppConfig, "accessKeyId" | "regionId" | "ecsInstanceId">): string {
  const source = JSON.stringify([config.accessKeyId.trim(), config.regionId.trim(), config.ecsInstanceId.trim(), "account"])
  let hash = 2166136261
  for (let index = 0; index < source.length; index++) {
    hash ^= source.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

export function scopedStorageKey(base: string, config: Pick<AppConfig, "accessKeyId" | "regionId" | "ecsInstanceId">): string {
  return `${base}_${accountStorageId(config)}`
}

export function bssEndpoint(config: AccountProfileFields): string {
  return config.site === "intl" ? "business.ap-southeast-1.aliyuncs.com" : "business.aliyuncs.com"
}

export function siteLabel(site: unknown): string {
  return site === "intl" ? "国际站" : "中国站"
}

export function accountDisplayName(config: AccountProfileFields, index = 0): string {
  const name = typeof config.name === "string" ? config.name.trim() : ""
  if (name) return name
  if (config.site === "intl") return "国际站"
  return index > 0 ? `账号 ${index + 1}` : "中国站"
}

export function newAccountId(now = Date.now()): string {
  return `acct_${now.toString(36)}${Math.floor(Math.random() * 1679616).toString(36)}`
}

export function loadAccountProfiles(defaults: AppConfig): AccountConfig[] {
  const storage = runtimeStorage()
  const list: AccountConfig[] = []
  let rawList: unknown = null
  let active: unknown = null
  try { rawList = parse(storage?.get(ACCOUNTS_STORAGE_KEY)) } catch {}
  try { active = parse(storage?.get(ACTIVE_CONFIG_STORAGE_KEY)) } catch {}

  if (Array.isArray(rawList)) {
    rawList.forEach((value, index) => {
      if (!ready(value)) return
      const profile = normalizeProfile(value, defaults, `acct_${index}`)
      if (!list.some(item => item.id === profile.id || accountStorageId(item) === accountStorageId(profile))) list.push(profile)
    })
  }

  if (ready(active)) {
    const profile = normalizeProfile(active, defaults, "default")
    if (!list.some(item => item.id === profile.id || accountStorageId(item) === accountStorageId(profile))) list.push(profile)
  }
  return list
}

export function saveAccountProfiles(list: AccountConfig[]): void {
  const storage = runtimeStorage()
  if (!storage || storage.set(ACCOUNTS_STORAGE_KEY, JSON.stringify(list)) === false) {
    throw new Error("本地账户列表保存失败")
  }
}

export function upsertAccountProfile(list: AccountConfig[], profile: AccountConfig): AccountConfig[] {
  const index = list.findIndex(item => item.id === profile.id)
  if (index < 0) return [...list, profile]
  const next = list.slice()
  next[index] = profile
  return next
}

export function removeAccountProfile(list: AccountConfig[], id: string | undefined): AccountConfig[] {
  return list.filter(item => item.id !== id)
}

export function activateAccount(profile: AccountConfig): void {
  runtimeStorage()?.set(ACTIVE_CONFIG_STORAGE_KEY, JSON.stringify(profile))
}

export interface WidgetAccountSelection<T extends AccountProfileFields> {
  mode: "single" | "all"
  accounts: T[]
  unmatched?: string
}

export function selectWidgetAccounts<T extends AccountProfileFields>(list: T[], parameter: unknown, activeId?: string): WidgetAccountSelection<T> {
  const raw = typeof parameter === "string" ? parameter.trim() : ""
  const key = raw.toLowerCase()
  if (list.length === 0) return { mode: "single", accounts: [] }
  if (!key) return { mode: "single", accounts: [list.find(item => item.id === activeId) ?? list[0]] }
  if (ALL_WORDS.includes(key)) return list.length > 1 ? { mode: "all", accounts: list } : { mode: "single", accounts: [list[0]] }

  const names = list.map((item, index) => accountDisplayName(item, index).toLowerCase())
  const exact = names.indexOf(key)
  if (exact >= 0) return { mode: "single", accounts: [list[exact]] }
  if (/^\d+$/.test(key)) {
    const position = Number(key)
    if (position >= 1 && position <= list.length) return { mode: "single", accounts: [list[position - 1]] }
  }
  if (INTL_WORDS.includes(key)) {
    const match = list.find(item => item.site === "intl")
    if (match) return { mode: "single", accounts: [match] }
  }
  if (CN_WORDS.includes(key)) {
    const match = list.find(item => item.site !== "intl")
    if (match) return { mode: "single", accounts: [match] }
  }
  const partial = names.findIndex(name => name.includes(key))
  if (partial >= 0) return { mode: "single", accounts: [list[partial]] }
  return { mode: "single", accounts: [], unmatched: raw }
}
