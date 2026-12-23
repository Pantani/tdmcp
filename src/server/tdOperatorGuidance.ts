/**
 * Per-family TouchDesigner building guidance, served to the agent as part of the
 * MCP server `instructions`. These are well-established, publicly documented
 * TouchDesigner behaviours (operator type names, parameter-name conventions,
 * family-specific gotchas) re-expressed in our own words — the kind of knowledge
 * an agent needs the moment it drops from a Layer 1 artist tool down to Layer 2/3
 * primitives (create_td_node, update_td_node_parameters, GLSL, instancing).
 *
 * Written independently from public TouchDesigner facts (docs.derivative.ca and
 * our own tdmcp://operators knowledge base); it is not a copy of any third-party
 * prompt, so it carries no external attribution or licensing obligation.
 */
export const TD_OPERATOR_GUIDANCE = `Building in TouchDesigner — core rules:
- Confirm parameter names and menu values before setting them. TD par names are abbreviated and not guessable (resolutionw, not width; lag1/lag2, not lag). Use get_parameter_menu or get_td_node_parameters, or read the tdmcp://operators/... knowledge — never guess a par name or menu value.
- End every processing chain in a null (nullTOP/nullCHOP/nullSOP/nullPOP) and reference the null, not the last processing op, so edits stay non-destructive.
- Name ops optype_purpose (noise_pos, cam_main, null_out).
- Use relative paths only: sibling = name, child = ./name, cross-COMP = parent.Shortcut.op('...'). Avoid absolute paths and ../.
- Give every COMP that others reference a parent shortcut, CapitalCased (parent.Project).
- Drive time from an LFO, Speed or Timer CHOP, never absTime.seconds.
- Set a textDAT's language par (it defaults to plain; set python or glsl).

Layout: ~175px horizontal between ops, ~125px vertical between parallel chains; flow left-to-right with the main chain at Y=0. For multi-input ops, stack sources vertically at the same X (input 0 highest) and keep helper ops just above their target.

TOP (textures, GPU): constantTOP is white by default — zero color and alpha for black. compositeTOP input 0 = foreground, input 1 = background. renderTOP needs a geometry and a camera assigned. Use rgba32float for data/HDR/feedback (8-bit formats clamp to [0,1]). Resolution inherits from input 0. Feedback loop: constant -> feedbackTOP -> processing -> null, with the feedbackTOP pointed at the downstream null and its resolution pinned to custom so it survives reset; a feedbackTOP reports an error until its Target TOP is set, so wire/point it before judging the network healthy. chopToTOP (and other *toTOP converters) read their source from a parameter (chopToTOP from the chop par as an op path), not from a wired input — setting the par, not connecting a wire, is what feeds it. cameraCOMP projection menu value is ortho (not orthographic).

CHOP (channels): lagCHOP uses lag1/lag2. parameterCHOP needs builtin on to read tx/ty/tz (custom pars only by default). A CHOP with no downstream does not cook — terminate with a null. Reference a channel as op('null')['chan']. Prefer math/function CHOPs over expressionCHOP for plain math.

POP (points, GPU) — prefer POPs over SOPs: points do not render until a generator sets connectivity to point primitives. Inside a geometryCOMP, delete the default torus, build the POP chain, then set display and render on the output null. Feedback lifecycle: initialize pulse -> start pulse -> play. In glslPOP write the auto-docked <name>_compute DAT, declare custom attributes before writing them, and use vec (runtime) uniforms, not const (which recompiles each change).

SOP (surfaces, CPU): use only when no POP equivalent exists (booleans, UV work). soptoPOP moves geometry onto the GPU.

COMP: a baseCOMP has no connectors until an in* op (inTOP/inCHOP/...) exists inside it; set connector order with multiple in* ops. Keep roughly 20 ops per COMP and decompose deeper. Custom par names take a capital first letter then lowercase/digits (Campadding, not camPadding).

MAT: points and particles need a pointspriteMAT — constant/pbr MATs render points invisible. pbrMAT renders black without an environment light and its metallic defaults to 1 (set 0 for non-metal). In glslMAT, guard code with #ifdef TD_VERTEX_SHADER / TD_PIXEL_SHADER and always TDDeform(TDPos()).

DAT: textDAT holds code (set its language), tableDAT holds rows/cols; read cells as op('t')['row','col']. Keep HTTP and heavy work out of execute callbacks. run(delayFrames=1) only defers the call — it still runs on the main cook thread, so blocking HTTP there stalls cooking; use a threaded/background read or an async TD operator for I/O and reserve run() for short TD-side updates.

GLSL: always wrap color output in TDOutputSwizzle(); omit #version (TD injects it); call texture(), not texture2D(). TOP/MAT uniforms must be declared in the shader; POP uniforms are auto-declared using their configured type (vec0type — float, vec2, vec3, ...), so do not redeclare them and match the type you read. Use rgba32float for data textures.

Python extensions: pair a textDAT (language python) with ext0object and ext0promote on. ext0object is a constant string such as me.mod("NameEXT").Name(me). Promotion exposes methods — use @property for data — and reinit extensions after editing the code.

Instancing: set instancing on and instanceop to a CHOP/DAT/TOP; instancefirstrow=names must be lowercase; transforms are instancetx/ty/tz (and r*/s*). OP paths resolve from inside the geometryCOMP, so pass them as parent.Shortcut.op('...').`;
