package relay

import (
	"regexp"
	"strings"

	"zenui/internal/zen/store"
)

// Preset is a curated free (or free-tier) upstream the dashboard offers as a
// one-click fill for the 自定义 API form. The user still supplies their own
// key — nothing here embeds credentials. Endpoints verified against the
// providers' docs and the community-maintained list
// github.com/cheahjs/free-llm-api-resources (2026-10).
//
// The free-tier shape is split into fields rather than one sentence: the
// dashboard lays every supplier out as the same four label/value rows, so a
// reader compares NVIDIA and ModelScope by scanning the same slots. Rank and
// Tier carry the ordering (tier 1 首选 → 3 备选); the number in Rank is the
// rank shown on the card.
type Preset struct {
	ID       string `json:"id"`
	Rank     int    `json:"rank"` // 1..N, the order the dashboard lists
	Tier     int    `json:"tier"` // 1 首选 / 2 可用 / 3 备选
	Name     string `json:"name"`
	BaseURL  string `json:"baseUrl"`
	Protocol string `json:"protocol"`
	Free     string `json:"free"`   // 免费档的形态：免费额度 / 免费档 / 付费
	Quota    string `json:"quota"`  // 额度或限速，写成"约 40 次/分"这种
	Region   string `json:"region"` // 海外 / 国内直连
	Models   string `json:"models"` // 免费档里实际能跑的东西
	Note     string `json:"note"`   // 接入要点（表单里的那行提示）
	KeyURL   string `json:"keyUrl"` // where to apply for the key
}

// Presets is the catalog the dashboard renders.
//
// The order is the ranking: 先能直接用、免费额度写得明白的，再要额外条件的，
// 最后是付费与实验性质的。同一 tier 内按"额度是否被写明"排——写明日额度或
// 每分钟速率的排在"按模型限速"之前。AMD is absent on purpose — AMD ships $100
// Developer Cloud GPU credits rather than a hosted free API, so there is no
// endpoint to point at.
var Presets = []Preset{
	{Tier: 1, ID: "modelscope", Name: "ModelScope", BaseURL: "https://api-inference.modelscope.cn/v1",
		Protocol: store.ProtocolOpenAI,
		Free:     "Free inference", Quota: "2000 calls a day", Region: "Direct from China",
		Models: "DeepSeek-V4-Pro、GLM-5.2、Qwen3.5-397B",
		Note:   "The free tier with the clearest quota, flagship models included.",
		KeyURL: "https://modelscope.cn/my/myaccesstoken"},
	{Tier: 1, ID: "nvidia-nim", Name: "NVIDIA NIM", BaseURL: "https://integrate.api.nvidia.com/v1",
		Protocol: store.ProtocolOpenAI,
		Free:     "Free quota", Quota: "about 40 calls a minute", Region: "Overseas",
		Models: "deepseek-ai/, qwen/, meta/, nvidia/ prefixes, several hundred of them",
		Note:   "Create a key at build.nvidia.com after signing up; model ids carry the vendor prefix.",
		KeyURL: "https://build.nvidia.com"},
	{Tier: 1, ID: "zhipu", Name: "Zhipu BigModel", BaseURL: "https://open.bigmodel.cn/api/paas/v4",
		Protocol: store.ProtocolOpenAI,
		Free:     "Flash line free", Quota: "Rate-limited per model", Region: "Direct from China",
		Models: "GLM-4.5-Flash、GLM-4-Flash、GLM-4V-Flash",
		Note:   "Only the Flash line is free; the same vendor's Pro tier is paid.",
		KeyURL: "https://open.bigmodel.cn/usercenter/apikeys"},
	{Tier: 1, ID: "siliconflow", Name: "SiliconFlow", BaseURL: "https://api.siliconflow.cn/v1",
		Protocol: store.ProtocolOpenAI,
		Free:     "Free all the time", Quota: "Rate-limited per model", Region: "Direct from China",
		Models: "Qwen3-8B / 14B / 32B、Qwen2.5-7B",
		Note:   "A zero-balance key still runs the small Qwen models; GLM-4-9B and the Pro tier are paid.",
		KeyURL: "https://cloud.siliconflow.cn/account/ak"},
	{Tier: 1, ID: "longcat", Name: "LongCat (Meituan)", BaseURL: "https://api.longcat.chat/openai/v1",
		Protocol: store.ProtocolOpenAI,
		Free:     "Works after signup", Quota: "Not stated", Region: "Direct from China",
		Models: "LongCat-Flash series, 1M context",
		Note:   "Long context is the point; good for feeding a whole document in.",
		KeyURL: "https://longcat.chat"},
	{Tier: 2, ID: "gemini", Name: "Google AI Studio", BaseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
		Protocol: store.ProtocolOpenAI,
		Free:     "Free", Quota: "Rate-limited per model", Region: "Overseas",
		Models: "gemini-2.5-flash and similar, enough for everyday work",
		Note:   "Create the key in aistudio; the host needs to reach googleapis.",
		KeyURL: "https://aistudio.google.com/apikey"},
	{Tier: 2, ID: "groq", Name: "Groq", BaseURL: "https://api.groq.com/openai/v1",
		Protocol: store.ProtocolOpenAI,
		Free:     "Free", Quota: "Rate-limited per model", Region: "Overseas",
		Models: "llama-3.3-70b and other open models",
		Note:   "LPU inference with the fastest first token; a narrow model list.",
		KeyURL: "https://console.groq.com/keys"},
	{Tier: 2, ID: "openrouter", Name: "OpenRouter", BaseURL: "https://openrouter.ai/api/v1",
		Protocol: store.ProtocolOpenAI,
		Free:     "Aggregator", Quota: ":free suffix is free", Region: "Overseas",
		Models: "deepseek/deepseek-r1:free and similar",
		Note:   "Only models with a :free suffix are free; selection goes by the suffix.",
		KeyURL: "https://openrouter.ai/keys"},
	{Tier: 2, ID: "github-models", Name: "GitHub Models", BaseURL: "https://models.github.ai/inference",
		Protocol: store.ProtocolOpenAI,
		Free:     "Free", Quota: "Rate-limited per model", Region: "Overseas",
		Models: "openai/gpt-4.1-mini and similar, with a namespace",
		Note:   "A GitHub PAT works directly as the key, no separate signup.",
		KeyURL: "https://github.com/settings/tokens"},
	{Tier: 2, ID: "huggingface", Name: "HuggingFace Router", BaseURL: "https://router.huggingface.co/v1",
		Protocol: store.ProtocolOpenAI,
		Free:     "Monthly grant", Quota: "Resets monthly", Region: "Overseas",
		Models: "open models hosted by various vendors",
		Note:   "The quota resets monthly; requests route to third-party hosts, so speed depends on them.",
		KeyURL: "https://huggingface.co/settings/tokens"},
	{Tier: 2, ID: "cerebras", Name: "Cerebras", BaseURL: "https://api.cerebras.ai/v1",
		Protocol: store.ProtocolOpenAI,
		Free:     "Free", Quota: "Rate-limited per model", Region: "Overseas",
		Models: "llama and qwen open models",
		Note:   "Wafer-scale inference, speed in the same class as Groq.",
		KeyURL: "https://cloud.cerebras.ai"},
	{Tier: 2, ID: "longcat-anthropic", Name: "LongCat (Anthropic protocol)", BaseURL: "https://api.longcat.chat/anthropic",
		Protocol: store.ProtocolAnthropic,
		Free:     "Works after signup", Quota: "Same as the OpenAI endpoint", Region: "Direct from China",
		Models: "The same LongCat-Flash models",
		Note:   "The same provider over another protocol, for clients like Claude Code that only speak /messages.",
		KeyURL: "https://longcat.chat"},
	{Tier: 3, ID: "mistral", Name: "Mistral", BaseURL: "https://api.mistral.ai/v1",
		Protocol: store.ProtocolOpenAI,
		Free:     "Experiment tier", Quota: "1 call a second", Region: "Overseas",
		Models: "mistral-large、codestral",
		Note:   "The free experiment tier is limited to 1 call a second: fine for trying, not for volume.",
		KeyURL: "https://console.mistral.ai/api-keys"},
	{Tier: 3, ID: "anthropic", Name: "Anthropic official", BaseURL: "https://api.anthropic.com/v1",
		Protocol: store.ProtocolAnthropic,
		Free:     "Paid", Quota: "Billed per token", Region: "Overseas",
		Models: "claude-opus-4-6 and similar",
		Note:   "No free tier; listed here as a comparison for the Anthropic protocol.",
		KeyURL: "https://console.anthropic.com/settings/keys"},
}

// Rank fills the ordinal each preset is shown with and keeps it in step with
// the slice order — the dashboard and the tests read Rank, not the index, so a
// single row can be moved without renumbering by hand.
func init() {
	for i := range Presets {
		Presets[i].Rank = i + 1
	}
}

// recommendPatterns lists, per provider, the model-id patterns worth enabling
// by default — curated from hands-on testing (NVIDIA free lane, Oct 2026:
// DeepSeek V4.1-Flash / Nemotron 3 Super / Nemotron 3 Ultra answer correctly
// at usable speeds; Kimi K3 and GLM-5.3 answer after 3-4 minute queues and are
// left out) and the provider's own free tier (Zhipu: the 4.x flash family).
var recommendPatterns = map[string][]string{
	"nvidia-nim": {
		"deepseek-ai/deepseek-v4.1-flash",
		"nvidia/nemotron-3-super",
		"nvidia/nemotron-3-ultra",
	},
	"integrate.api.nvidia.com": {
		"deepseek-ai/deepseek-v4.1-flash",
		"nvidia/nemotron-3-super",
		"nvidia/nemotron-3-ultra",
	},
	"zhipu": {
		"glm-4-flash", "glm-4.5-flash", "glm-4v-flash", "glm-4.1v-thinking-flash",
	},
	"open.bigmodel.cn": {
		"glm-4-flash", "glm-4.5-flash", "glm-4v-flash", "glm-4.1v-thinking-flash",
	},
	// SiliconFlow's free tier (verified Oct 2026 against a zero-balance key):
	// the Qwen small family answers for free; GLM-4-9B-0414, Hunyuan, Ling and
	// everything Pro/ are paid.
	"siliconflow": {
		"Qwen/Qwen2.5-7B-Instruct", "Qwen/Qwen3-8B", "Qwen/Qwen3-14B", "Qwen/Qwen3-32B",
	},
	"api.siliconflow.cn": {
		"Qwen/Qwen2.5-7B-Instruct", "Qwen/Qwen3-8B", "Qwen/Qwen3-14B", "Qwen/Qwen3-32B",
	},
	// ModelScope free inference (verified Oct 2026): the flagship tier answers
	// fast — DeepSeek-V4-Pro 1.5s, GLM-5.2 1.2s, Qwen3.5-397B 3.5s. MiniMax-M3
	// / ERNIE / GLM-4.7-Flash / LongCat-Lite returned empty deployments.
	"modelscope": {
		"deepseek-ai/DeepSeek-V4-Pro", "deepseek-ai/DeepSeek-V4.1-Flash",
		"ZhipuAI/GLM-5.2", "Qwen/Qwen3.5-397B", "Qwen/Qwen3.5-122B",
		"Qwen/Qwen3.8-Flash-Next", "stepfun-ai/Step-3.7-Flash",
	},
	"api-inference.modelscope.cn": {
		"deepseek-ai/DeepSeek-V4-Pro", "deepseek-ai/DeepSeek-V4.1-Flash",
		"ZhipuAI/GLM-5.2", "Qwen/Qwen3.5-397B", "Qwen/Qwen3.5-122B",
		"Qwen/Qwen3.8-Flash-Next", "stepfun-ai/Step-3.7-Flash",
	},
}

// junkRe filters non-chat entries (embedders, safety nets, parsers, …) that
// clutter big catalogs like NVIDIA NIM's.
var junkRe = regexp.MustCompile(`(?i)embed|rerank|retriev|guard|reward|parse|whisper|image|diffusion|ocr|safety|topic-control|moderation|tts|speech|transcri|clip`)

// smallRe filters sub-33B dense models and small MoE (太落后太低端的不要).
// Anchors keep "120b-a12b" and "a12b" from matching the 12b alternative.
var smallRe = regexp.MustCompile(`(?i)(^|[^a-z0-9])(1|2|3|4|6\.7|7|8|9|11|12|14|20|22|24|30|31|32)b([^a-z0-9]|$)`)

// oldRe filters 2023-2024 vintage families.
var oldRe = regexp.MustCompile(`(?i)llama-?2|codellama|chatqa|mixtral|codestral|mistral-7b|mistral-nemo|minitron|recurrentgemma|deepseek-coder|llama-3\.[12]|nemotron-4-340b|gemma-2\b`)

// RecommendedModels picks the model ids a provider should enable by default:
// a curated list for known providers (matched by preset id or base-URL host,
// with word-boundary matching so glm-4-flash never drags in paid glm-4-flashx),
// falling back to a junk/small/vintage heuristic for unknown catalogs. The
// result never contains ids outside the fetched list.
func RecommendedModels(presetID, baseURL string, models []string) []string {
	pats := recommendPatterns[strings.ToLower(strings.TrimSpace(presetID))]
	if pats == nil {
		if host := hostOf(baseURL); host != "" {
			pats = recommendPatterns[strings.ToLower(host)]
		}
	}
	if pats != nil {
		var out []string
		for _, m := range models {
			for _, pat := range pats {
				if matchPattern(m, pat) {
					out = append(out, m)
					break
				}
			}
		}
		if len(out) > 0 {
			return out
		}
		// curated list matched nothing (catalog rotated) → heuristic below
	}
	out := []string{}
	for _, m := range models {
		if junkRe.MatchString(m) || smallRe.MatchString(m) || oldRe.MatchString(m) {
			continue
		}
		out = append(out, m)
	}
	return out
}

// matchPattern reports whether id equals pat or extends it on a word boundary
// ("glm-4-flash" matches "glm-4-flash-250414" but not "glm-4-flashx").
func matchPattern(id, pat string) bool {
	id, pat = strings.ToLower(strings.TrimSpace(id)), strings.ToLower(strings.TrimSpace(pat))
	if id == pat {
		return true
	}
	if !strings.HasPrefix(id, pat) || len(id) == len(pat) {
		return false
	}
	switch id[len(pat)] {
	case '-', '_', '.', ':', '@', '/':
		return true
	}
	return false
}

func hostOf(baseURL string) string {
	u := NormalizeBaseURL(baseURL)
	if i := strings.Index(u, "://"); i >= 0 {
		u = u[i+3:]
	}
	if i := strings.Index(u, "/"); i >= 0 {
		u = u[:i]
	}
	return strings.ToLower(u)
}
