module Raw = {
  type invokeOptions = {headers?: Dict.t<string>}

  @module("@tauri-apps/api/core")
  external invoke: (string, ~args: 'args=?, ~options: invokeOptions=?) => promise<'result> =
    "invoke"

  @module("@tauri-apps/api/core")
  external convertFileSrc: (string, ~protocol: string=?) => string = "convertFileSrc"
}

@module("@tauri-apps/api/core")
external isTauri: unit => bool = "isTauri"

module Resource = {
  type t

  @get external rid: t => int = "rid"
  @send external close: t => promise<unit> = "close"
}

module PluginListener = {
  type t

  @get external plugin: t => string = "plugin"
  @get external event: t => string = "event"
  @get external channelId: t => int = "channelId"
  @send external unregister: t => promise<unit> = "unregister"
}

@module("@tauri-apps/api/core")
external addPluginListener: (
  string,
  string,
  'payload => unit,
) => promise<PluginListener.t> = "addPluginListener"

type permissionState = [#granted | #denied | #prompt | #"prompt-with-rationale"]

@module("@tauri-apps/api/core")
external checkPermissions: string => promise<'state> = "checkPermissions"

@module("@tauri-apps/api/core")
external requestPermissions: string => promise<'state> = "requestPermissions"

module LowLevel = {
  @module("@tauri-apps/api/core")
  external serializeToIpcFn: string = "SERIALIZE_TO_IPC_FN"

  @module("@tauri-apps/api/core")
  external transformCallback: (~callback: 'response => unit=?, ~once: bool=?) => int =
    "transformCallback"
}

/** Maps a raw IPC JSON payload to a typed value. Used by `Command`,
    `Channel`, and `Event` for decoder definitions, and re-used by the
    Phase 2 `Schema` package as the target type for schema-derived
    decoders. */
type decoder<'value> = JSON.t => result<'value, string>

type invokeError =
  | DecodeError(string)
  | RustError(JSON.t)

/** Intra-package helpers. NOT part of the stable public API; do not
    depend on the shape of `Internal` outside `@rescript-tauri/core`. */
module Internal = {
  /** Decode a raw JSON payload and forward the result to a user
      callback. Shared by `Channel.onMessage` and `Event._wrap` so the
      decode-then-dispatch pattern lives in one place. */
  let applyDecoder = (
    decoder: decoder<'a>,
    raw: JSON.t,
    callback: result<'a, string> => unit,
  ): unit => callback(decoder(raw))

  @val external objectTag: unknown => string = "Object.prototype.toString.call"

  /** Preserve Tauri's JSON rejection payload. Only actual JS errors
      need special handling because their message is non-enumerable. */
  let exnToJson = (exn: exn): JSON.t => {
    let fallback = JSON.Encode.string("(non-Error exception)")
    switch exn {
    | JsExn(jsExn) if objectTag(jsExn) == "[object Error]" =>
      Dict.fromArray([
        ("name", JSON.Encode.string(jsExn->JsExn.name->Option.getOr("Error"))),
        ("message", JSON.Encode.string(jsExn->JsExn.message->Option.getOr(""))),
      ])->JSON.Encode.object
    | JsExn(value) =>
      // The bridge may also reject with a non-JSON value, e.g. a cyclic object.
      try {
        switch JSON.stringifyAny(value) {
        | Some(json) => JSON.parseOrThrow(json)
        | None => fallback
        }
      } catch {
      | _ => fallback
      }
    | _ => fallback
    }
  }
}

module Command = {
  type t<'args, 'result> = {
    name: string,
    encodeArgs: 'args => JSON.t,
    decodeResult: decoder<'result>,
  }

  let make = (~name, ~encodeArgs, ~decodeResult) => {name, encodeArgs, decodeResult}

  // Read the original rejection before ReScript treats JSON containing
  // an RE_EXN_ID field as a native exception.
  @send external thenResult: (promise<'a>, 'a => 'b, unknown => 'b) => promise<'b> = "then"

  let invoke = async (cmd, args, ~options=?) => {
    let encoded = cmd.encodeArgs(args)
    await Raw.invoke(cmd.name, ~args=encoded, ~options?)->thenResult(
      raw => {
        try {
          cmd.decodeResult(raw)->Result.mapError(msg => DecodeError(msg))
        } catch {
        | JsExn(error) =>
          let message = switch Type.Classify.classify(error) {
          | String(msg) => msg
          | _ => error->JsExn.message->Option.getOr("Decoder threw an exception")
          }
          Error(DecodeError(message))
        | Failure(msg) => Error(DecodeError(msg))
        | _ => Error(DecodeError("Decoder threw an exception"))
        }
      },
      reason => Error(RustError(Internal.exnToJson(JsExn(reason)))),
    )
  }

  let invokeExn = async (cmd, args, ~options=?) => {
    let encoded = cmd.encodeArgs(args)
    let raw = await Raw.invoke(cmd.name, ~args=encoded, ~options?)
    switch cmd.decodeResult(raw) {
    | Ok(v) => v
    | Error(msg) => JsError.throwWithMessage("Core.Command decode error: " ++ msg)
    }
  }
}

module Channel = {
  type internal

  type t<'message> = {
    instance: internal,
    decode: decoder<'message>,
  }

  @module("@tauri-apps/api/core") @new
  external _make: unit => internal = "Channel"

  @set external _setOnmessage: (internal, JSON.t => unit) => unit = "onmessage"

  @get external _getId: internal => int = "id"

  let make = (~decode) => {
    instance: _make(),
    decode,
  }

  let onMessage = (chan, callback) =>
    chan.instance->_setOnmessage(raw => Internal.applyDecoder(chan.decode, raw, callback))

  let id = chan => chan.instance->_getId
}
