(function () {
    "use strict";

    /*
     * Slang Translate — Endcord Mobile (Revenge / Bunny)
     *
     * Traduz o que você envia (PT-BR gíria -> EN gíria) e o que recebe (EN -> PT-BR),
     * com um botão 🌐 na barra de mensagem para ligar/desligar.
     * A tradução usa qualquer API compatível com o formato /chat/completions da OpenAI.
     */

    var vd = vendetta;
    var React = vd.metro.common.React;
    var RN = vd.metro.common.ReactNative;
    var h = React.createElement;
    var View = RN.View, Text = RN.Text, Pressable = RN.Pressable,
        ScrollView = RN.ScrollView, TextInput = RN.TextInput, Switch = RN.Switch;
    var FluxDispatcher = vd.metro.common.FluxDispatcher;
    var store = vd.plugin.storage;
    var log = vd.logger;
    var patcher = vd.patcher;

    var DEFAULTS = {
        enabled: true,
        translateSent: true,
        translateReceived: true,
        skipOwn: true,
        apiKey: "",
        apiBase: "https://api.openai.com/v1",
        model: "gpt-4o-mini",
        glossary: "",
        showButton: true,
        previewBeforeSend: true
    };

    var unpatches = [];
    var pendingRedraw = new Set();
    var translations = new Map();
    var inflight = new Map();
    var failures = 0;
    var cooldownUntil = 0;
    var warnedKey = false;
    var ChatButton = null;
    var LanguageIcon = null;

    // ---------------------------------------------------------------- helpers

    function getBunny() {
        try { return typeof window !== "undefined" ? window.bunny : undefined; } catch (e) { return undefined; }
    }

    function moduleAt(path) {
        try {
            var b = getBunny();
            return b && b.metro && typeof b.metro.findByFilePath === "function"
                ? b.metro.findByFilePath(path) : undefined;
        } catch (e) { return undefined; }
    }

    function findStore(name) {
        try { return vd.metro.findByStoreName(name); } catch (e) { return undefined; }
    }

    function myId() {
        try {
            var u = findStore("UserStore").getCurrentUser();
            return u ? String(u.id) : "";
        } catch (e) { return ""; }
    }

    function toast(message, icon) {
        try {
            var id = icon ? vd.ui.assets.getAssetIDByName(icon) : undefined;
            vd.ui.toasts.showToast(String(message), id);
        } catch (e) { /* toast é só cosmetic */ }
    }

    function setting(key) {
        var value = store[key];
        return value === undefined ? DEFAULTS[key] : value;
    }

    function initSettings() {
        Object.keys(DEFAULTS).forEach(function (key) {
            if (store[key] === undefined || typeof store[key] !== typeof DEFAULTS[key]) {
                store[key] = DEFAULTS[key];
            }
        });
    }

    function isOn() { return !!setting("enabled"); }

    function toggleEnabled() {
        store.enabled = !isOn();
        toast(isOn() ? "🌐 Tradução ATIVADA" : "🌐 Tradução DESATIVADA", "LanguageIcon");
    }

    // ------------------------------------------------------------ translation

    var BASE_GLOSSARY = [
        "PT -> EN: kk/lol, vlw/thx, blz/ok, mn/bro, qro/wanna, tm/love u, flw/see ya, nsei/idk, dboa/chill, brabo/sick, foda/dope, q/lol, pa/man, fds/weekend, sair/flex",
        "EN -> PT: lol/kk, brb/já volto, wtf/q merda, omg/nossa, idk/nsei, tbh/falando a verdade, ngl/pelo amor, irl/na vida real, gg/boa, np/sem problemas, u/vc, ur/seu, pls/pfv, gonna/vou, wanna/quer, sus/suspeito, cap/fake, no cap/sem brincadeira"
    ].join("\n");

    function systemPrompt(target) {
        var extra = String(setting("glossary") || "").trim();
        return [
            "You translate Discord chat messages for a Brazilian Portuguese / English bilingual group.",
            "Translate the user's message into: " + target + ".",
            "Rules:",
            "- Sound like a real person chatting on Discord: short, casual, natural. Never formal or literal.",
            "- Use the target language's everyday slang, jokes and abbreviations when the original has them.",
            "- Preserve the speaker's intent and conversational context: distinguish playful teasing, sarcasm, joking, casual chat and genuine disagreement when the wording gives clues.",
            "- Keep the same tone, energy, teasing, swear-word intensity and line breaks. Do not make a joke sound hostile or an argument sound friendly.",
            "- NEVER change Discord mentions (<@id>, <#id>, <@&id>), custom emoji (<:name:id>, <a:name:id>), links, URLs, code blocks, inline code or regular emojis.",
            "- Preserve Markdown formatting and punctuation where possible. Do not add explanations or invent context.",
            "- If the message is ALREADY in the target language, output it EXACTLY as received.",
            "- Output ONLY the translated text. No quotes, no labels, no explanation.",
            "Common slang pairs (use naturally, never force them):",
            BASE_GLOSSARY
        ].concat(extra ? ["The user's own glossary (follow it when relevant):", extra] : []).join("\n");
    }

    function cleanTranslation(text) {
        var out = String(text || "").trim();
        var quoted = out.match(/^["'“”]([\s\S]*)["'“”]$/);
        if (quoted) out = quoted[1].trim();
        out = out.replace(/^(?:translation|tradu[cç][aã]o)\s*:\s*/i, "");
        return out.trim();
    }

    function translate(text, target) {
        var key = String(setting("apiKey") || "").trim();
        if (!key) {
            if (!warnedKey) {
                warnedKey = true;
                toast("🌐 Coloque sua chave de API nas configurações do Slang Translate", "CircleXIcon-primary");
            }
            return Promise.reject(new Error("Chave de API não configurada"));
        }
        if (Date.now() < cooldownUntil) return Promise.reject(new Error("Tradução pausada após falhas"));

        var base = String(setting("apiBase") || "https://api.openai.com/v1").replace(/\/+$/, "");
        var model = String(setting("model") || "gpt-4o-mini").trim() || "gpt-4o-mini";
        var body = {
            model: model,
            temperature: 0.7,
            max_tokens: Math.min(1024, Math.max(96, Math.ceil(text.length * 1.6))),
            messages: [
                { role: "system", content: systemPrompt(target) },
                { role: "user", content: text }
            ]
        };

        return fetch(base + "/chat/completions", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Authorization": "Bearer " + key },
            body: JSON.stringify(body)
        }).then(function (res) {
            return res.json().catch(function () { return {}; }).then(function (data) {
                if (!res.ok) throw new Error((data && data.error && data.error.message) || ("HTTP " + res.status));
                var out = cleanTranslation(data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content);
                if (!out) throw new Error("Resposta vazia da API");
                failures = 0;
                return out;
            });
        }).catch(function (e) {
            failures++;
            if (failures >= 3) {
                cooldownUntil = Date.now() + 60000;
                failures = 0;
                toast("🌐 API falhou 3x; pausado por 1 min", "CircleXIcon-primary");
            }
            throw e;
        });
    }

    // Translate only ordinary text. Keep code, mentions, custom emoji and URLs byte-for-byte.
    function translatePreserving(text, target) {
        var protectedPattern = /(```[\s\S]*?```|`[^`\n]*`|https?:\/\/[^\s<>]+|<@!?\d+>|<@&\d+>|<#\d+>|<a?:[\w~]+:\d+>)/g;
        var parts = String(text).split(protectedPattern);
        return Promise.all(parts.map(function (part, index) {
            if (index % 2 === 1 || !part.trim()) return Promise.resolve(part);
            return translate(part, target).then(function (out) { return out || part; });
        })).then(function (translated) { return translated.join(""); });
    }

    // ------------------------------------------------------------------ send

    function patchSend() {
        var actions;
        try { actions = vd.metro.findByProps("sendMessage", "editMessage"); } catch (e) { actions = undefined; }
        if (!actions || typeof actions.sendMessage !== "function") throw new Error("Ações de mensagem não encontradas");

        function rewrite(data, isEdit) {
            if (!isOn() || !setting("translateSent") || !data || typeof data.content !== "string") return Promise.resolve();
            var content = data.content.trim();
            if (!content || content.length > 2000 || content.charAt(0) === "/") return Promise.resolve();
            if (/^```/.test(content)) return Promise.resolve();
            return translatePreserving(content, "American English with natural informal slang and abbreviations").then(function (out) {
                if (out && out !== data.content) data.content = out;
            }).catch(function (e) {
                log.error("não foi possível traduzir a mensagem enviada", e);
                toast("🌐 Falha na tradução; mensagem enviada como estava", "CircleXIcon-primary");
            });
        }

        unpatches.push(patcher.instead("sendMessage", actions, function (args, original) {
            var self = this;
            var data = args && args[1];
            var before = data && typeof data.content === "string" ? data.content : "";
            return rewrite(data, false).then(function () {
                var translated = data && typeof data.content === "string" ? data.content : before;
                if (setting("previewBeforeSend") && translated && translated !== before) {
                    try {
                        vd.ui.alerts.showConfirmationAlert({
                            title: "🌐 Conferir tradução antes de enviar",
                            content: "ORIGINAL:\n" + before + "\n\nENGLISH:\n" + translated,
                            confirmText: "Enviar tradução",
                            cancelText: "Cancelar",
                            onConfirm: function () { original.apply(self, args); }
                        });
                        return; // O envio original fica bloqueado até a confirmação.
                    } catch (e) {
                        log.error("não foi possível abrir o preview; enviando a tradução", e);
                    }
                }
                return original.apply(self, args);
            });
        }));
        unpatches.push(patcher.instead("editMessage", actions, function (args, original) {
            var self = this;
            return rewrite(args[2], true).then(function () { return original.apply(self, args); });
        }));
    }

    // --------------------------------------------------------------- incoming

    function redraw(record) {
        if (!record || !record.id) return;
        pendingRedraw.add(record.id);
        setTimeout(function () {
            try {
                FluxDispatcher.dispatch({
                    type: "MESSAGE_UPDATE",
                    message: { id: record.id, channel_id: record.channel_id }
                });
            } catch (e) { /* ignore */ }
        }, 0);
    }

    function patchRows() {
        var RowManager;
        try { RowManager = vd.metro.findByName("RowManager"); } catch (e) { RowManager = undefined; }
        if (!RowManager || typeof RowManager.prototype.generate !== "function") {
            throw new Error("Gerador de mensagens (RowManager) não encontrado");
        }

        unpatches.push(patcher.after("generate", RowManager.prototype, function (args, row) {
            var input = args && args[0];
            var record = input && input.message;
            var native = row && row.type === 1 ? row.message : undefined;
            if (!native || !record || typeof record.content !== "string") return;

            // Faz o Discord reconstruir a linha depois que a tradução chegar
            if (pendingRedraw.delete(record.id)) row.changeType = 2;

            if (!isOn() || !setting("translateReceived")) return;
            if (setting("skipOwn") && record.author && String(record.author.id) === myId()) return;

            var content = record.content.trim();
            if (!content || content.length > 2000 || content.charAt(0) === "/") return;

            var key = String(record.id) + "\u0000" + content;
            var cached = translations.get(key);

            if (cached === undefined) {
                translations.set(key, null);
                if (inflight.has(key)) return;
                var job = translatePreserving(content, "Brazilian Portuguese with natural BR slang and abbreviations")
                    .then(function (out) {
                        if (out && out !== content) {
                            translations.set(key, out);
                            redraw(record);
                        } else {
                            translations.set(key, "");
                        }
                    })
                    .catch(function (e) {
                        translations.delete(key);
                        log.error("não foi possível traduzir a mensagem recebida", e);
                        setTimeout(function () { translations.delete(key); }, 30000);
                    })
                    .then(function () { inflight.delete(key); });
                inflight.set(key, job);
                return;
            }

            if (cached && Array.isArray(native.content)) {
                var line = "\n\n🌐 " + cached;
                var last = native.content[native.content.length - 1];
                if (last && last.type === "text" && last.content === line) return;
                native.content = native.content.concat([{ type: "text", content: line }]);
            }
        }));
    }

    // ------------------------------------------------------------ chat button

    function resolveComponents() {
        try {
            var m = moduleAt("modules/chat_input/native/action_buttons/ChatInputActionButton.tsx");
            ChatButton = m && m.default;
            var im = moduleAt("design/components/Icon/native/redesign/generated/LanguageIcon.tsx");
            LanguageIcon = im && im.LanguageIcon;
        } catch (e) { /* botão de texto como fallback */ }
    }

    function TranslateButton() {
        vd.storage.useProxy(store);
        var on = isOn();
        var label = on ? "Slang Translate ligado" : "Slang Translate desligado";

        if (ChatButton) {
            var IconComponent = LanguageIcon
                ? function (props) { return h(LanguageIcon, props); }
                : function () { return h(Text, { style: { fontSize: 16 } }, "🌐"); };
            return h(ChatButton, {
                accessibilityLabel: label,
                accessibilityState: { checked: on },
                IconComponent: IconComponent,
                onPress: toggleEnabled
            });
        }
        return h(Pressable, {
            onPress: toggleEnabled,
            accessibilityRole: "button",
            accessibilityLabel: label,
            style: { justifyContent: "center", alignItems: "center", paddingHorizontal: 6 }
        }, h(Text, { style: { fontSize: 18, opacity: on ? 1 : 0.45 } }, "🌐"));
    }

    function patchChatButton() {
        resolveComponents();
        if (!setting("showButton")) return;
        var paths = [
            { path: "modules/chat_input/native/action_buttons/ChatInputRightActions.tsx", side: "right" },
            { path: "modules/chat_input/native/action_buttons/ChatInputActions.tsx", side: "left" }
        ];
        for (var i = 0; i < paths.length; i++) {
            var mod = moduleAt(paths[i].path);
            var comp = mod && mod.default;
            var holder = null, name = null;
            if (typeof comp === "function") { holder = mod; name = "default"; }
            else if (comp && typeof comp.type === "function") { holder = comp; name = "type"; }
            else if (comp && comp.type && typeof comp.type.render === "function") { holder = comp.type; name = "render"; }
            else if (comp && typeof comp.render === "function") { holder = comp; name = "render"; }
            if (!holder) continue;

            var side = paths[i].side;
            var key = "endcord-slang-translate-" + side;
            unpatches.push(patcher.after(name, holder, function (args, tree) {
                try {
                    var node = vd.utils.findInReactTree(tree, function (n) {
                        return n && n.props && Array.isArray(n.props.children);
                    });
                    if (!node) return tree;
                    var children = node.props.children;
                    for (var j = children.length - 1; j >= 0; j--) {
                        if (children[j] && children[j].key === key) children.splice(j, 1);
                    }
                    if (setting("showButton")) {
                        var el = h(TranslateButton, { key: key });
                        if (side === "right") children.push(el);
                        else children.unshift(el);
                    }
                } catch (e) {
                    log.error("falha ao adicionar botão na barra de chat", e);
                }
                return tree;
            }));
            return; // um botão só
        }
        log.warn("barra de chat não encontrada; use as configurações para ligar/desligar");
    }

    // --------------------------------------------------------------- settings

    function SwitchRow(p) {
        return h(View, {
            style: { flexDirection: "row", alignItems: "center", paddingVertical: 10 }
        },
            h(View, { style: { flex: 1, paddingRight: 12 } },
                h(Text, { style: { color: "#f2f3f5", fontSize: 15, fontWeight: "600" } }, p.label),
                p.sub ? h(Text, { style: { color: "#b5bac1", fontSize: 12, marginTop: 2 } }, p.sub) : null
            ),
            h(Switch, {
                value: !!p.value,
                onValueChange: p.onChange,
                trackColor: { false: "#4e5058", true: "#5865f2" },
                thumbColor: "#ffffff"
            })
        );
    }

    function Field(p) {
        return h(View, { style: { marginTop: 12 } },
            h(Text, { style: { color: "#b5bac1", fontSize: 12, marginBottom: 6 } }, p.label),
            h(TextInput, {
                value: String(p.value || ""),
                onChangeText: p.onChange,
                placeholder: p.placeholder,
                placeholderTextColor: "#80848e",
                autoCapitalize: "none",
                autoCorrect: false,
                secureTextEntry: !!p.secure,
                multiline: !!p.multiline,
                style: {
                    backgroundColor: "#1e1f22", color: "#f2f3f5", borderRadius: 10,
                    paddingHorizontal: 12, paddingVertical: 10, fontSize: 14,
                    minHeight: p.multiline ? 90 : 42, textAlignVertical: p.multiline ? "top" : "center"
                }
            })
        );
    }

    function Settings() {
        vd.storage.useProxy(store);

        function test() {
            toast("🌐 Testando a API...");
            translate("o que ta rolando mn? kk", "English with natural informal slang and abbreviations")
                .then(function (out) {
                    vd.ui.alerts.showConfirmationAlert({
                        title: "Slang Translate · teste",
                        content: "PT: o que ta rolando mn? kk\n\nEN: " + out,
                        confirmText: "OK",
                        cancelText: "Fechar",
                        onConfirm: function () { }
                    });
                })
                .catch(function (e) {
                    toast("🌐 Erro: " + (e && e.message ? e.message : String(e)), "CircleXIcon-primary");
                });
        }

        return h(ScrollView, {
            style: { flex: 1, backgroundColor: "#2b2d31" },
            contentContainerStyle: { padding: 16, paddingBottom: 40 },
            keyboardShouldPersistTaps: "handled"
        },
            h(Text, { style: { color: "#f2f3f5", fontSize: 20, fontWeight: "800" } }, "🌐 Slang Translate"),
            h(Text, { style: { color: "#b5bac1", fontSize: 12, marginTop: 4, lineHeight: 17 } },
                "PT-BR com gíria -> inglês americano informal ao enviar. Inglês -> PT-BR ao receber. O botão 🌐 liga/desliga tudo; o preview pode pedir confirmação antes do envio."),

            h(View, { style: { backgroundColor: "#313338", borderRadius: 14, padding: 14, marginTop: 16 } },
                h(SwitchRow, { label: "Tradução ligada", sub: "Mesmo controle do botão na barra de chat", value: isOn(), onChange: function (v) { store.enabled = v; } }),
                h(SwitchRow, { label: "Traduzir o que eu envio", sub: "PT-BR -> EN antes de enviar", value: !!setting("translateSent"), onChange: function (v) { store.translateSent = v; } }),
                h(SwitchRow, { label: "Traduzir o que recebo", sub: "EN -> PT-BR, aparece abaixo da mensagem original", value: !!setting("translateReceived"), onChange: function (v) { store.translateReceived = v; } }),
                h(SwitchRow, { label: "Não traduzir minhas mensagens recebidas", value: !!setting("skipOwn"), onChange: function (v) { store.skipOwn = v; } }),
                h(SwitchRow, { label: "Mostrar botão na barra", value: !!setting("showButton"), onChange: function (v) { store.showButton = v; } }),
                h(SwitchRow, { label: "Mostrar preview antes de enviar", sub: "Confirme a tradução antes de enviar a mensagem", value: !!setting("previewBeforeSend"), onChange: function (v) { store.previewBeforeSend = v; } })
            ),

            h(View, { style: { backgroundColor: "#313338", borderRadius: 14, padding: 14, marginTop: 14 } },
                h(Text, { style: { color: "#f2f3f5", fontSize: 15, fontWeight: "700" } }, "API (OpenAI-compatible)"),
                h(Text, { style: { color: "#b5bac1", fontSize: 12, marginTop: 3 } }, "Sua chave fica salva só no app. Use OpenAI, Groq, DeepSeek, OpenRouter, Gemini compatível etc."),
                h(Field, { label: "Chave de API", value: setting("apiKey"), secure: true, placeholder: "sk-...", onChange: function (v) { store.apiKey = v; warnedKey = false; cooldownUntil = 0; } }),
                h(Field, { label: "Endereço da API", value: setting("apiBase"), placeholder: "https://api.openai.com/v1", onChange: function (v) { store.apiBase = v; } }),
                h(Field, { label: "Modelo", value: setting("model"), placeholder: "gpt-4o-mini", onChange: function (v) { store.model = v; } }),
                h(Field, {
                    label: "Glossário extra (opcional)",
                    value: setting("glossary"),
                    multiline: true,
                    placeholder: "ex.: brabo = sick, dboa = chill",
                    onChange: function (v) { store.glossary = v; }
                }),
                h(Pressable, {
                    onPress: test,
                    style: { backgroundColor: "#5865f2", borderRadius: 10, paddingVertical: 12, alignItems: "center", marginTop: 16 }
                }, h(Text, { style: { color: "#fff", fontWeight: "700" } }, "Testar tradução"))
            ),

            h(Text, { style: { color: "#80848e", fontSize: 11, marginTop: 16, lineHeight: 16 } },
                "Dica: se a API falhar 3 vezes seguidas, o plugin pausa por 1 minuto. Mensagens já traduzidas ficam em cache até você reabrir o app.")
        );
    }

    // -------------------------------------------------------------- lifecycle

    return {
        onLoad: function () {
            initSettings();
            try { patchSend(); }
            catch (e) { log.error("não foi possível interceptar o envio", e); toast("🌐 Envio: " + e.message, "CircleXIcon-primary"); }
            try { patchRows(); }
            catch (e) { log.error("não foi possível interceptar mensagens recebidas", e); toast("🌐 Recebidas: " + e.message, "CircleXIcon-primary"); }
            try { patchChatButton(); }
            catch (e) { log.error("não foi possível adicionar o botão", e); }
        },

        onUnload: function () {
            unpatches.slice().forEach(function (u) { try { u(); } catch (e) { /* ignore */ } });
            unpatches.length = 0;
            translations.clear();
            inflight.clear();
            pendingRedraw.clear();
        },

        settings: Settings
    };
})()
