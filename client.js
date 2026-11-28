window.__ModuleLoader__.load({
	id: "@deepseek-ai/dsh-canvas",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		//#region src/client/index.ts
		/**
		* 画布按钮的浏览器半。
		*
		* 注册到 `sidebar.footer.action` 席位（ui-cordis 用它做角标，是最贴近
		* 「侧栏一个动作按钮」的席位）。
		*
		* 为什么用 <a target="_blank"> 而不是 window.open：
		*   浏览器半是沙箱化的，只拿到 React / console / styles / host，
		*   fetch、setTimeout 这类全局都不可用；而锚点开新标签页是浏览器自身行为，
		*   不需要任何全局 API。这是最稳的写法。
		*
		* 画布地址可用 CANVAS_WEB_URL 覆盖（构建时注入），默认本地 3300。
		*/
		const name = "canvas-button";
		/** 需要 slot 服务；Cordis 保证它在 slots 就绪后才 apply。 */
		const inject = ["slots"];
		const CANVAS_URL = `http://127.0.0.1:${Number({}.CANVAS_BRIDGE_PORT ?? 3399)}/?v=3`;
		function apply(ctx) {
			ctx.effect(() => ctx.slots.inject("sidebar.footer.action", () => ctx.slots.register({
				name: "sidebar.footer.action",
				id: "open-canvas"
			}, () => (0, react.createElement)("a", {
				href: CANVAS_URL,
				target: "_blank",
				rel: "noreferrer",
				title: "在新标签页打开画布（含 MD 阅读器与节点规范）",
				style: {
					display: "inline-flex",
					alignItems: "center",
					gap: "4px",
					padding: "4px 8px",
					borderRadius: "6px",
					fontSize: "12px",
					textDecoration: "none",
					color: "inherit",
					whiteSpace: "nowrap"
				}
			}, "画布"))));
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		exports.name = name;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map