package channels

import (
	"strings"

	"zenui/internal/zen/chprov"
)

// 渠道表是**编译期清单**：每一步都由 chprov 的描述表派生，避免「两处各写一份」。
//
// # 两条纪律（都是参考实现用真缺陷换来的）
//
//  1. **决定候选表可见性的是「有没有额度来源」，不是「有没有归一化补丁」**。
//     只把渠道加进归一表、不加进额度来源，症状恒定**静默**：模型层看起来接好了，
//     候选层却被剔除，用户在轮换列表里**永远看不到**那一家，且零报错零日志。
//     本项目把这两件事写在**同一条记录**里（Channel.ExpiryWired + chprov.Spec），
//     没有「加了一处、忘了另一处」的缝。
//
//  2. **TierNone 不是「不参与」**。上游确实没有额度端点的那几家（qiniu / nvidia /
//     groq / …）按「永久额度」参与轮换：代价是耗尽后会被选中并失败一次；
//     代价更大的是把它们踢出轮换 —— 面板上有、候选表里永远轮不到、无日志。
//     每一家的档位都进面板，用户能看到「这家为什么排最后」。

// 协议族。取值与 store.ProtocolOpenAI / ProtocolAnthropic 一致，但这里**不复用**
// store 的常量：渠道表是编译期元数据，不该为了两个字符串把包依赖倒挂过来。
const (
	ProtocolOpenAI    = "openai"
	ProtocolAnthropic = "anthropic"
)

// 认证头形态。这不是「登录流程」，而是「这个渠道的凭据从哪来、发请求时带什么头」
// —— 面板据此告诉用户该贴 Key 还是该去登录。逐家的**登录形态**在 chprov 表里。
const (
	AuthBearer          = "bearer"
	AuthPasteKey        = "paste-key"
	AuthOAuthDevice     = "oauth-device"
	AuthBrowserCallback = "browser-callback"
	AuthSMS             = "sms"
)

// 计费单位。CreditUnitNone 表示「拿不到额度信息」—— 这不是「免费」，别混用。
const (
	CreditPoints = "credits"
	CreditTokens = "token"
	CreditNone   = "None"
)

// Channel 是一条渠道元数据。
//
// ExpiryWired 与 Tier 是**唯一**两个有行为后果的字段：
// ExpiryWired=true 参与跨渠道轮换（本项目的 29 家全部为 true：上面第 2 条纪律）；
// Tier 说明它按哪一档折算（expiry / never / none），面板照此解释排序。
type Channel struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Vendor      string `json:"vendor"`
	Protocol    string `json:"protocol"`
	AuthForm    string `json:"authForm"`
	BaseURL     string `json:"baseUrl"`
	ExpiryWired bool   `json:"wired"`
	// Tier 是参与资格档位（chprov.TierExpiry / TierNever / TierNone）。
	Tier       string `json:"tier"`
	CreditUnit string `json:"creditUnit"`
	DailyClaim bool   `json:"dailyClaim"`
	// VisionNote 记图片输入的**实测**结论：「支持」/「不支持」/「逐模型」。
	// 不写推测：参考实现里 accio 的 multimodal:false 模型**不报错、静默忽略图片**，
	// 把答案幻觉出来，故那一栏按逐模型声明。
	VisionNote string `json:"visionNote"`
	Note       string `json:"note"`
}

// channelMeta 是**展示层**元数据：名字、厂商、协议族、认证形态、计费单位、
// 签到能力、读图实测结论、面板上那句解释。行为字段（Tier / 额度端点 / 登录形态）
// 一律来自 chprov 描述表，本表不重复登记 —— 否则两处会漂移。
var channelMeta = map[string]Channel{
	"astudio":      {ID: "astudio", Name: "AStudio (iFlytek)", Vendor: "iFlytek", Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey, CreditUnit: CreditPoints, VisionNote: "As the remote catalog declares", Note: "Import from a local plugin or enter your own session; daily rewards use a cookie and inference uses a separate bearer token. The Spark pool is separate and doesn't count toward the main balance."},
	"autoclaw":     {ID: "autoclaw", Name: "AutoClaw (CN)", Vendor: "Zhipu", Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey, CreditUnit: CreditPoints, VisionNote: "As the remote catalog declares", Note: "Supports wallet queries and a daily check-in; credit expiry isn't derived until the wallet ledger matches the usable balance. CN and international accounts are stored separately."},
	"autoclawintl": {ID: "autoclawintl", Name: "AutoClaw (international)", Vendor: "Zhipu", Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey, CreditUnit: CreditPoints, VisionNote: "As the remote catalog declares", Note: "Separate domain and credentials for the international site; supports the wallet and daily check-in. When the upstream returns no claim count, only the claim state is shown."},
	"magicrew":     {ID: "magicrew", Name: "MagiCrew (CN)", Vendor: "MagiCrew", Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey, CreditUnit: CreditPoints, VisionNote: "As the remote catalog declares", Note: "The web sign-in JWT covers check-in, balance and catalog; the model gateway issues its own API key. Limited-time batches expire on Beijing time."},
	"magicrewintl": {ID: "magicrewintl", Name: "MagiCrew (international)", Vendor: "MagiCrew", Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey, CreditUnit: CreditPoints, VisionNote: "As the remote catalog declares", Note: "Pick the organization on the web page first, then import a local plugin account or enter the JWT and org code; never mix CN credentials on the international site."},
	"workbuddy": {
		ID: "workbuddy", Name: "WorkBuddy (international)", Vendor: "Tencent",
		Protocol: ProtocolOpenAI, AuthForm: AuthBrowserCallback,
		CreditUnit: CreditPoints, DailyClaim: false,
		VisionNote: "Per model: deepseek-v4.1-flash takes images, hy3 / hy4-preview don't",
		Note:       "Billing resource packs carry deductionEndTime. The international edition has no check-in endpoint (usage notices only).",
	},
	"qoder": {
		ID: "qoder", Name: "Qoder (CN)", Vendor: "Alibaba family",
		Protocol: ProtocolOpenAI, AuthForm: AuthOAuthDevice,
		CreditUnit: CreditPoints, DailyClaim: true,
		VisionNote: "As the model declares (is_vl comes with the catalog)",
		Note:       "The built-in QoderCN relay supports several accounts; qodercn is a compatibility entry sharing one channel. It only joins rotation with a positive balance, and the permanent sentinel converts to no expiry.",
	},
	"qodercn": {
		ID: "qodercn", Name: "Qoder (CN)", Vendor: "Alibaba family",
		Protocol: ProtocolOpenAI, AuthForm: AuthOAuthDevice,
		CreditUnit: CreditPoints, DailyClaim: true,
		VisionNote: "As the model declares",
		Note:       "qoder's compatibility alias; display and inference use the same channel.",
	},
	"buddy": {
		ID: "buddy", Name: "CodeBuddy (Tencent)", Vendor: "Tencent",
		Protocol: ProtocolOpenAI, AuthForm: AuthBrowserCallback,
		CreditUnit: CreditPoints, DailyClaim: true,
		VisionNote: "Supported",
		Note:       "Resource packs carry deductionEndTime (same shape as workbuddy). state + browser authorization + polling for the token.",
	},
	"codearts": {
		ID: "codearts", Name: "CodeArts (Huawei Cloud)", Vendor: "Huawei Cloud",
		Protocol: ProtocolOpenAI, AuthForm: AuthBrowserCallback,
		CreditUnit: CreditPoints, DailyClaim: true,
		VisionNote: "As the model declares",
		Note:       "Huawei Cloud SDK-HMAC-SHA256 signature; the top-level end_date is the plan period end, and only the base credit pack follows it.",
	},
	"lobsterai": {
		ID: "lobsterai", Name: "LobsterAI (Youdao)", Vendor: "Youdao",
		Protocol: ProtocolOpenAI, AuthForm: AuthBrowserCallback,
		CreditUnit: CreditPoints, DailyClaim: true,
		VisionNote: "Not supported",
		Note:       "The upstream's proprietary id deepseek-flash is really DeepSeek-V4.1-Flash. The local loopback takes the code and exchanges it for a token.",
	},
	"trae": {
		ID: "trae", Name: "TRAE (ByteDance)", Vendor: "ByteDance",
		Protocol: ProtocolOpenAI, AuthForm: AuthBrowserCallback,
		CreditUnit: CreditPoints, DailyClaim: true,
		VisionNote: "Per model",
		Note:       "Cloud-IDE-JWT header plus a custom SSE stream; the three identity ids (device/market/session) all derive from uid, so changing accounts means changing the header.",
	},
	"cline": {
		ID: "cline", Name: "Cline", Vendor: "Cline",
		Protocol: ProtocolOpenAI, AuthForm: AuthOAuthDevice,
		CreditUnit: CreditPoints, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "WorkOS device code; balance is an aggregate scalar (assumed micro-USD, no source evidence), so there's no expiry and it joins on permanent quota.",
	},
	"loomy": {
		ID: "loomy", Name: "Loomy (iFlytek)", Vendor: "iFlytek",
		Protocol: ProtocolOpenAI, AuthForm: AuthSMS,
		CreditUnit: CreditPoints, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "The only channel that signs in by SMS or WeChat QR and can't renew automatically; the daily grant resets per calendar day, the one case where \"next midnight\" is allowed.",
	},
	"raccoon": {
		ID: "raccoon", Name: "Raccoon Work (SenseTime)", Vendor: "SenseTime",
		Protocol: ProtocolOpenAI, AuthForm: AuthBrowserCallback,
		CreditUnit: CreditPoints, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "WeChat QR or SMS, either one; the sign-in reward is one-off (idempotent), not a daily check-in. Display names carry the multiplier (· x0.75), which is exactly what PriceFactor strips.",
	},
	"minimax": {
		ID: "minimax", Name: "MiniMax Code (CN)", Vendor: "MiniMax",
		Protocol: ProtocolAnthropic, AuthForm: AuthOAuthDevice,
		CreditUnit: CreditPoints, DailyClaim: true,
		VisionNote: "Some models",
		Note:       "Anthropic Messages protocol family; every details[] entry carries expire_at_ms (milliseconds), so it converts exactly.",
	},
	"minimaxintl": {
		ID: "minimaxintl", Name: "MiniMax Code (international)", Vendor: "MiniMax",
		Protocol: ProtocolAnthropic, AuthForm: AuthOAuthDevice,
		CreditUnit: CreditPoints, DailyClaim: true,
		VisionNote: "Some models",
		Note:       "Shares one implementation with the CN edition, only the host changes. The international site splits by egress IP: without xff the token isn't accepted, so conversion always fails.",
	},
	"zcode": {
		ID: "zcode", Name: "ZCode (Zhipu z.ai)", Vendor: "Zhipu",
		Protocol: ProtocolAnthropic, AuthForm: AuthOAuthDevice,
		CreditUnit: CreditTokens, DailyClaim: true,
		VisionNote: "Not supported",
		Note:       "Official CLI device-style sign-in; each data.balances[] carries expires_at. A missing Authorization returns 401, a missing X-Device-Mid returns 400 code 3001.",
	},
	"opencode": {
		ID: "opencode", Name: "OpenCode", Vendor: "OpenCode",
		Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey,
		CreditUnit: CreditPoints, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "The catalog comes from models.dev and model ids pass through to the upstream; that's the only injection surface in normalization. The balance is a locally derived channel availability with no network call.",
	},
	"officeace": {
		ID: "officeace", Name: "OfficeAce (Huawei MaaS)", Vendor: "Huawei Cloud",
		Protocol: ProtocolOpenAI, AuthForm: AuthOAuthDevice,
		CreditUnit: CreditPoints, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "Every credit bucket in the subscription carries expiresAt (claiming is automatic, no manual check-in). A reading must be tied to a credential: with no credential it reports \"not signed in\".",
	},
	"accio": {
		ID: "accio", Name: "Accio (Alibaba)", Vendor: "Alibaba",
		Protocol: ProtocolOpenAI, AuthForm: AuthBrowserCallback,
		CreditUnit: CreditPoints, DailyClaim: false,
		VisionNote: "Per model (models with multimodal:false silently ignore images and hallucinate an answer)",
		Note:       "The three endpoints take parameters differently: userinfo needs POST + body, the others GET + query (getting it wrong returns 405/400).",
	},
	"qiniu": {
		ID: "qiniu", Name: "Qiniu", Vendor: "Qiniu",
		Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey,
		CreditUnit: CreditNone, DailyClaim: false,
		VisionNote: "As the model declares (the upstream hasn't been measured reading images)",
		Note:       "The upstream has no quota endpoint at all: usage is only visible in the console. That isn't \"not implemented yet\", so it joins on permanent quota.",
	},
	"gemini": {
		ID: "gemini", Name: "Gemini（Code Assist / AI Studio）", Vendor: "Google",
		Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey,
		CreditUnit: CreditPoints, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "Google OAuth + PKCE (callback 127.0.0.1:8845); quota is bucketed per model with no expiry field, so it joins on permanent quota. Needs a proxy to connect.",
	},
	"modelscope": {
		ID: "modelscope", Name: "ModelScope", Vendor: "ModelScope community",
		Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey,
		CreditUnit: CreditPoints, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "The free tier is the clearest (2000 calls a day) but it doesn't say when the quota resets, so it joins on permanent quota rather than guessing midnight.",
	},
	"nvidia-nim": {
		ID: "nvidia-nim", Name: "NVIDIA NIM", Vendor: "NVIDIA",
		Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey,
		CreditUnit: CreditNone, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "The free quota is limited by rate (about 40 calls a minute) with no expiring pool, so it joins on permanent quota and is placed last.",
	},
	"zhipu": {
		ID: "zhipu", Name: "Zhipu BigModel", Vendor: "Zhipu",
		Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey,
		CreditUnit: CreditPoints, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "Only the Flash line is selected (the Pro tier is paid). Same Zhipu ecosystem as zcode / minimax but not the same upstream.",
	},
	"siliconflow": {
		ID: "siliconflow", Name: "SiliconFlow", Vendor: "SiliconFlow",
		Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey,
		CreditUnit: CreditPoints, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "A zero-balance key still runs the small Qwen models; free all the time but rate-limited per model, so it joins on permanent quota.",
	},
	"longcat": {
		ID: "longcat", Name: "LongCat (Meituan)", Vendor: "Meituan",
		Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey,
		CreditUnit: CreditNone, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "The OpenAI and Anthropic endpoints are two protocols from the same provider, merged into one line. Works right after signup with no stated quota.",
	},
	"groq": {
		ID: "groq", Name: "Groq", Vendor: "Groq",
		Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey,
		CreditUnit: CreditNone, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "LPU inference with the fastest first token; rate-limited per model, so there's no expiring pool and it joins on permanent quota.",
	},
	"openrouter": {
		ID: "openrouter", Name: "OpenRouter", Vendor: "OpenRouter",
		Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey,
		CreditUnit: CreditPoints, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "Only models with a :free suffix are free, and that suffix is stripped during normalization. The quota endpoint hasn't been measured, so nothing is registered.",
	},
	"github-models": {
		ID: "github-models", Name: "GitHub Models", Vendor: "GitHub",
		Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey,
		CreditUnit: CreditNone, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "A GitHub PAT works directly as the key; rate-limited per model, so it joins on permanent quota.",
	},
	"huggingface": {
		ID: "huggingface", Name: "HuggingFace Router", Vendor: "HuggingFace",
		Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey,
		CreditUnit: CreditNone, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "The quota resets monthly but the reset time isn't sent in the payload, so it joins on permanent quota (same reason as modelscope).",
	},
	"cerebras": {
		ID: "cerebras", Name: "Cerebras", Vendor: "Cerebras",
		Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey,
		CreditUnit: CreditNone, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "Wafer-scale inference, in the same class as Groq; rate-limited per model, so it joins on permanent quota.",
	},
	"mistral": {
		ID: "mistral", Name: "Mistral", Vendor: "Mistral",
		Protocol: ProtocolOpenAI, AuthForm: AuthPasteKey,
		CreditUnit: CreditNone, DailyClaim: false,
		VisionNote: "As the model declares",
		Note:       "The free experiment tier is limited to 1 call a second, so expiry doesn't apply and it joins on permanent quota.",
	},
	"anthropic": {
		ID: "anthropic", Name: "Anthropic official", Vendor: "Anthropic",
		Protocol: ProtocolAnthropic, AuthForm: AuthPasteKey,
		CreditUnit: CreditNone, DailyClaim: false,
		VisionNote: "Supported",
		Note:       "Paid and billed per token; listed here as a comparison for the Anthropic protocol, so it joins on permanent quota.",
	},
}

// baseURLOf 是**推理端点**（不是额度端点）：面板显示「这一家打的是哪个域名」，
// 用户据此判断要不要挂代理。额度端点在 chprov 描述表里（两者常常不是同一个 host，
// 例如 gemini 的推理在 generativelanguage、配额在 cloudcode-pa）。
var baseURLOf = map[string]string{
	"astudio":       "https://astronstudio-api-volces-prod.xf-yun.com/model-gateway/v1",
	"autoclaw":      "https://autoglm-acceleration-api.zhipuai.cn/autoclaw-proxy/proxy/autoclaw",
	"autoclawintl":  "https://autoglm-api.autoglm.ai/autoclaw-proxy/proxy/autoclaw",
	"magicrew":      "https://i-magic-service.letsmagic.cn/v1",
	"magicrewintl":  "https://magic-service.magicrew.ai/v1",
	"workbuddy":     "https://www.workbuddy.ai/v2",
	"qoder":         "http://127.0.0.1:8095/v1",
	"qodercn":       "http://127.0.0.1:8095/v1",
	"buddy":         "https://copilot.tencent.com/v2",
	"codearts":      "https://opengw.developer.huaweicloud.com/api/v1",
	"lobsterai":     "https://lobsterai-server.youdao.com",
	"trae":          "https://trae-api-cn.mchost.guru",
	"cline":         "https://api.cline.bot/api/v1",
	"loomy":         "https://loomyad.xunfei.cn/api/v1",
	"raccoon":       "https://xiaohuanxiong.com",
	"minimax":       "https://agent.minimax.cn/mavis/api/v1/llm/v1",
	"minimaxintl":   "https://agent.minimax.io/mavis/api/v1/llm/v1",
	"zcode":         "https://api.z.ai/api/anthropic/v1",
	"opencode":      "https://opencode.ai/inference/openai/v1",
	"officeace":     "https://officeace.cn-southwest-2.huaweicloud-agentarts.com/v2",
	"accio":         "https://phoenix-gw.alibaba.com",
	"qiniu":         "https://api.qnaigc.com/v1",
	"gemini":        "https://generativelanguage.googleapis.com/v1beta/openai",
	"modelscope":    "https://api-inference.modelscope.cn/v1",
	"nvidia-nim":    "https://integrate.api.nvidia.com/v1",
	"zhipu":         "https://open.bigmodel.cn/api/paas/v4",
	"siliconflow":   "https://api.siliconflow.cn/v1",
	"longcat":       "https://api.longcat.chat/openai/v1",
	"groq":          "https://api.groq.com/openai/v1",
	"openrouter":    "https://openrouter.ai/api/v1",
	"github-models": "https://models.github.ai/inference",
	"huggingface":   "https://router.huggingface.co/v1",
	"cerebras":      "https://api.cerebras.ai/v1",
	"mistral":       "https://api.mistral.ai/v1",
	"anthropic":     "https://api.anthropic.com/v1",
}

// Channels 是完整清单，**顺序即面板顺序**：先已接线的账号渠道，再其余。
//
// 它由 chprov 的描述表派生：每次调用重新拼一遍（29 条，成本可忽略），
// 换来的是「描述表加一家 ⇒ 面板自动多一行」，不存在漏登记某一面的缝。
func Channels() []Channel {
	specs := chprov.All()
	out := make([]Channel, 0, len(specs))
	for _, s := range specs {
		// Both legacy ids use the same CN auth, credential pool and forwarder.
		// Keep the alias accepted by ByID/SpecOf, but display and rank it once.
		if s.ID == "qodercn" {
			continue
		}
		meta, ok := channelMeta[s.ID]
		if !ok {
			// 描述表里有、展示表里没有：面板会渲染出一行 id 而不是名字。
			// 这不是「静默失败」而是可见的空格子，但**仍然**应该在测试里被挡住
			// （见 channels_test 的 TestEverySpecHasDisplayMetadata）。
			meta = Channel{ID: s.ID, Name: s.ID, Vendor: "Not registered"}
		}
		meta.BaseURL = baseURLOf[s.ID]
		meta.Tier = s.Tier
		mode, _ := chprov.CheckinCapability(s.ID)
		meta.DailyClaim = mode == "automatic" || mode == "manual"
		// 29 家全部参与轮换：这是本项目与参考实现的一处**有意分歧**。
		// 参考实现只让「有临期折算」的 12 家参与；用户明确要求「那 27 个渠道也全部
		// 加进去」，因为「面板上有、候选表里永远轮不到」才是最难解释的状态。
		// 代价如实写进每一家的 note（TierNone 耗尽后会被选中并失败一次）。
		meta.ExpiryWired = s.Tier != ""
		out = append(out, meta)
	}
	return out
}

// ByID 找一条渠道元数据。
func ByID(id string) (Channel, bool) {
	id = strings.TrimSpace(id)
	if id == "qodercn" {
		id = "qoder"
	}
	for _, c := range Channels() {
		if c.ID == id {
			return c, true
		}
	}
	return Channel{}, false
}

// WiredIDs 是参与轮换的渠道 id（按表内顺序）。面板的「先烧谁」默认序就是它。
func WiredIDs() []string {
	out := []string{}
	for _, c := range Channels() {
		if c.ExpiryWired {
			out = append(out, c.ID)
		}
	}
	return out
}

// IsWired 报告某渠道是否参与轮换。未知渠道一律 false —— 「没登记」不等于「可用」。
func IsWired(id string) bool {
	c, ok := ByID(id)
	return ok && c.ExpiryWired
}
