// Lightweight, dependency-free syntax highlighting for the tutorial site.
// It is intentionally small: comments, preprocessor lines, strings, numbers,
// keywords and a handful of well-known type names. The output is escaped HTML.

const LANG_ALIASES = {
  'c++': 'cpp', cc: 'cpp', cxx: 'cpp', h: 'cpp', hpp: 'cpp', c: 'cpp', glsl: 'cpp',
  hlsl: 'cpp', slang: 'cpp', spirv: 'plain', jsonc: 'json', json5: 'json',
  sh: 'bash', shell: 'bash', powershell: 'bash', ps1: 'bash', console: 'bash',
  cmake: 'cmake', txt: 'plain', text: 'plain', plaintext: 'plain', out: 'plain',
  xml: 'markup', html: 'markup', svg: 'markup', gltf: 'json', ini: 'bash',
};

const CPP_KEYWORDS = [
  'alignas','alignof','and','asm','auto','bitfield','break','case','catch','char','class','const','constexpr',
  'const_cast','continue','decltype','default','delete','do','double','dynamic_cast','else','enum','explicit',
  'export','extern','false','final','float','for','friend','goto','if','inline','int','interface','long','mutable',
  'namespace','new','noexcept','nullptr','operator','override','private','protected','public','register',
  'reinterpret_cast','requires','restrict','return','short','signed','sizeof','static','static_assert','static_cast',
  'struct','switch','template','this','thread_local','throw','true','try','typedef','typeid','typename','union',
  'unsigned','using','virtual','void','volatile','wchar_t','while',
  // Slang / shading-language control flow and qualifiers
  'discard','in','out','inout','uniform','groupshared','column_major','row_major','static const','import','module',
  'shader','binding','location','push_constant','vk',
  // Common methods / intrinsic names kept deliberately sparse
  'return','break','continue',
];

const CPP_TYPES = [
  'bool','int8_t','int16_t','int32_t','int64_t','uint8_t','uint16_t','uint32_t','uint64_t','size_t','ptrdiff_t',
  'float2','float3','float4','float2x2','float3x3','float4x4','float4x3','half','half2','half3','half4',
  'int2','int3','int4','uint2','uint3','uint4','bool2','bool3','bool4','matrix','vector',
  'Sampler2D','SamplerCube','Texture2D','Texture2DArray','Texture3D','TextureCube','RWTexture2D','RWTexture3D',
  'StructuredBuffer','RWStructuredBuffer','ConstantBuffer','RWByteAddressBuffer','ByteAddressBuffer',
  'RaytracingAccelerationStructure','RayQuery','RayDesc','SamplerState','SamplerComparisonState',
  'SV_POSITION','SV_Target0','SV_Target','SV_VertexID','SV_IsFrontFace','SV_DispatchThreadID','SV_GroupID',
  'VkResult','VkFormat','VkImage','VkImageView','VkBuffer','VkDeviceMemory','VkDescriptorSet','VkCommandBuffer',
  'vk::raii::Device','vk::raii::Buffer','vk::raii::Image','vk::raii::Pipeline','vk::raii::CommandBuffer',
  'CANDIDATE_NON_OPAQUE_TRIANGLE','COMMITTED_TRIANGLE_HIT','RAY_FLAG_NONE','RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH',
];

const CPP_CONSTANTS = [
  'true','false','nullptr','NULL','VK_NULL_HANDLE','VK_TRUE','VK_FALSE','RAY_FLAG_NONE','CANDIDATE_NON_OPAQUE_TRIANGLE',
  'COMMITTED_TRIANGLE_HIT','eUse','eStorage','Stage','Access','Layout',
];

const CMAKE_COMMANDS = new Set([
  'cmake_minimum_required','project','set','option','if','elseif','else','endif','foreach','endforeach','function',
  'endfunction','add_executable','add_library','add_custom_command','add_custom_target','target_link_libraries',
  'target_include_directories','target_compile_definitions','target_compile_options','target_sources','find_package',
  'find_program','file','message','include','install','list','string','return','break','continue','foreach',
]);

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function keywordSetFor(lang) {
  if (lang === 'cpp') {
    return {
      keywords: new Set(CPP_KEYWORDS),
      types: new Set(CPP_TYPES),
      constants: new Set(CPP_CONSTANTS),
    };
  }
  if (lang === 'json') {
    return { keywords: new Set(['true', 'false', 'null']), types: new Set(), constants: new Set() };
  }
  if (lang === 'bash') {
    return {
      keywords: new Set(['if','then','else','elif','fi','for','while','do','done','case','esac','in','function','local','export','set','echo','exit','return','cd','mkdir','cmake','node','pnpm','npm','git']),
      types: new Set(),
      constants: new Set(['true','false']),
    };
  }
  if (lang === 'cmake') {
    return { keywords: new Set(), types: new Set(), constants: new Set(['ON','OFF','TRUE','FALSE','REQUIRED','PRIVATE','PUBLIC','INTERFACE','STATUS','WARNING']) };
  }
  return { keywords: new Set(), types: new Set(), constants: new Set() };
}

export function highlight(code, info = '') {
  const langPart = String(info || '').trim().split(/\s+/)[0].toLowerCase();
  const lang = LANG_ALIASES[langPart] || 'plain';
  if (lang === 'plain' || lang === 'markup') {
    return escapeHtml(code);
  }

  const { keywords, types, constants } = keywordSetFor(lang);
  const commentPattern =
    lang === 'bash' || lang === 'cmake'
      ? '#[^\n]*'
      : lang === 'json'
        ? '(?!)'
        : '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/';

  const numberPattern =
    lang === 'json'
      ? '-?\\b(?:0|[1-9]\\d*)(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b'
      : '\\b(?:0[xX][0-9a-fA-F]+|\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?[uUlLfF]?)\\b';

  const stringPattern =
    lang === 'json'
      ? '"(?:\\\\.|[^"\\\\])*"'
      : '"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'|\x60(?:\\\\.|[^\x60\\\\])*\x60';

  const wordPattern = '[A-Za-z_][A-Za-z0-9_]*';
  const parts = [];
  if (lang === 'cpp') parts.push('(?<preproc>^[ \\t]*#[^\\n]*)');
  if (lang !== 'json') parts.push('(?<comment>' + commentPattern + ')');
  else parts.push('(?<comment>' + commentPattern + ')');
  parts.push('(?<string>' + stringPattern + ')');
  parts.push('(?<number>' + numberPattern + ')');
  parts.push('(?<word>' + wordPattern + ')');
  const re = new RegExp(parts.join('|'), 'gm');

  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(code)) !== null) {
    if (m.index > last) out += escapeHtml(code.slice(last, m.index));
    const g = m.groups || {};
    const text = m[0];
    if (g.preproc) {
      out += '<span class="tok-pre">' + escapeHtml(text) + '</span>';
    } else if (g.comment) {
      out += '<span class="tok-com">' + escapeHtml(text) + '</span>';
    } else if (g.string) {
      out += '<span class="tok-str">' + escapeHtml(text) + '</span>';
    } else if (g.number) {
      out += '<span class="tok-num">' + escapeHtml(text) + '</span>';
    } else if (g.word) {
      if (keywords.has(text)) out += '<span class="tok-kw">' + escapeHtml(text) + '</span>';
      else if (types.has(text)) out += '<span class="tok-type">' + escapeHtml(text) + '</span>';
      else if (constants.has(text)) out += '<span class="tok-const">' + escapeHtml(text) + '</span>';
      else if (lang === 'cmake' && CMAKE_COMMANDS.has(text.toLowerCase())) out += '<span class="tok-kw">' + escapeHtml(text) + '</span>';
      else out += escapeHtml(text);
    } else {
      out += escapeHtml(text);
    }
    last = m.index + m[0].length;
  }
  if (last < code.length) out += escapeHtml(code.slice(last));
  return out;
}

export { escapeHtml };
