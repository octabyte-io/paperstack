var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// paperstack-shared:@octabyte-io/paperstack-plugin-sdk/ui
var require_ui = __commonJS({
  "paperstack-shared:@octabyte-io/paperstack-plugin-sdk/ui"(exports, module) {
    var shared = globalThis["__paperstackPluginUI"];
    if (shared === void 0) throw new Error("This plugin UI file runs only inside a PaperStack page.");
    module.exports = shared["@octabyte-io/paperstack-plugin-sdk/ui"];
  }
});

// src/ui.tsx
var import_ui = __toESM(require_ui(), 1);
var HelloSection = ({ person }) => `Hello from the frozen Hello, ${person.name}!`;
var ui_default = (0, import_ui.defineUI)({ sections: { hello: HelloSection } });
export {
  ui_default as default
};
