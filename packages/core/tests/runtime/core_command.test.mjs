import { afterEach, beforeEach, describe, expect, it } from "vitest"

// ReScript's `result` and variant runtime representation:
//   Ok(v)    →  { TAG: "Ok", _0: v }
//   Error(v) →  { TAG: "Error", _0: v }
//   DecodeError(s) → { TAG: "DecodeError", _0: s }
//   RustError(j)   → { TAG: "RustError", _0: j }
const Ok = (v) => ({ TAG: "Ok", _0: v })
const Err = (v) => ({ TAG: "Error", _0: v })

describe("Core.Command", () => {
  let Mocks
  let Command

  beforeEach(async () => {
    Mocks = await import("../../src/Mocks.res.mjs")
    Command = (await import("../../src/Core.res.mjs")).Command
  })

  afterEach(() => {
    Mocks.clearMocks()
  })

  it("invoke returns Ok on a successful round-trip", async () => {
    Mocks.mockIPC(async (cmd, args) => {
      expect(cmd).toBe("greet")
      expect(args).toEqual({ name: "ReScript" })
      return "hello"
    })

    const greet = Command.make(
      "greet",
      ({ name }) => ({ name }),
      (raw) => (typeof raw === "string" ? Ok(raw) : Err("expected string")),
    )

    const result = await Command.invoke(greet, { name: "ReScript" })
    expect(result).toEqual(Ok("hello"))
  })

  it("invoke returns Error(DecodeError) when the decoder fails", async () => {
    Mocks.mockIPC(async () => 42) // wrong shape

    const greet = Command.make(
      "greet",
      ({ name }) => ({ name }),
      (raw) => (typeof raw === "string" ? Ok(raw) : Err("expected string")),
    )

    const result = await Command.invoke(greet, { name: "ReScript" })
    expect(result.TAG).toBe("Error")
    expect(result._0.TAG).toBe("DecodeError")
    expect(result._0._0).toBe("expected string")
  })

  it.each([
    ["string", "permission denied"],
    ["object", { name: "Denied", message: "missing permission", details: { code: 403 } }],
    ["object with an exception-like key", { RE_EXN_ID: "rust", code: 401 }],
    ["array", ["invalid", { field: "name" }]],
    ["number", 0],
    ["boolean", false],
    ["null", null],
  ])("invoke preserves %s rejections as RustError", async (_, payload) => {
    Mocks.mockIPC(() => Promise.reject(payload))
    const greet = Command.make("greet", () => ({}), Ok)

    expect(await Command.invoke(greet, {})).toEqual(Err({ TAG: "RustError", _0: payload }))
  })

  it("invoke uses a JSON fallback for a cyclic rejection", async () => {
    const cycle = {}
    cycle.self = cycle
    Mocks.mockIPC(() => Promise.reject(cycle))
    const greet = Command.make("greet", () => ({}), Ok)

    expect(await Command.invoke(greet, {})).toEqual(
      Err({ TAG: "RustError", _0: "(non-Error exception)" }),
    )
  })

  it("invoke keeps the name and message of a rejected JS Error", async () => {
    Mocks.mockIPC(async () => {
      throw new Error("rust fail")
    })

    const greet = Command.make(
      "greet",
      () => ({}),
      () => Ok(""),
    )

    const result = await Command.invoke(greet, {})
    expect(result).toEqual(Err({ TAG: "RustError", _0: { name: "Error", message: "rust fail" } }))
  })

  it("invoke returns DecodeError when the decoder throws after a successful call", async () => {
    Mocks.mockIPC(async () => 42)
    const greet = Command.make(
      "greet",
      () => ({}),
      () => {
        throw new TypeError("expected string")
      },
    )

    expect(await Command.invoke(greet, {})).toEqual(
      Err({ TAG: "DecodeError", _0: "expected string" }),
    )
  })

  it("invokeExn rethrows the rust-side rejection as-is", async () => {
    Mocks.mockIPC(async () => {
      throw new Error("boom")
    })

    const greet = Command.make(
      "greet",
      () => ({}),
      () => Ok(""),
    )

    await expect(Command.invokeExn(greet, {})).rejects.toThrow("boom")
  })

  it("invokeExn raises a descriptive error on decoder failure", async () => {
    Mocks.mockIPC(async () => 42)

    const greet = Command.make(
      "greet",
      () => ({}),
      (raw) => (typeof raw === "string" ? Ok(raw) : Err("expected string")),
    )

    await expect(Command.invokeExn(greet, {})).rejects.toThrow(/Core\.Command decode error/)
  })

  it("invokeExn returns the decoded value on a successful round-trip", async () => {
    // Covers the Ok branch of invokeExn (Core.res.mjs:81 `return v._0`).
    // The earlier invokeExn tests only drive the decode-failure and
    // rust-rejection error paths.
    Mocks.mockIPC(async (cmd, args) => {
      expect(cmd).toBe("greet")
      expect(args).toEqual({ name: "ReScript" })
      return "hello, ReScript"
    })

    const greet = Command.make(
      "greet",
      ({ name }) => ({ name }),
      (raw) => (typeof raw === "string" ? Ok(raw) : Err("expected string")),
    )

    const out = await Command.invokeExn(greet, { name: "ReScript" })
    expect(out).toBe("hello, ReScript")
  })
})
