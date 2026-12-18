---
title: 音频：OpenAL Soft 与 HRTF
slug: 音频openal-soft-与-hrtf
chapter: physics-audio
order: 5
summary: AudioSystem::Initialize() 调用 alcOpenDevice / alcCreateContext / alcMakeContextCurrent 创建输出上下文； 每个音源对应一个 OpenAL source；
sources:
  - src/render/renderer_compute.cpp:1-658
  - shaders/audio/hrtf.slang:1-262
---
## 播放后端

桌面端音频使用 **OpenAL Soft**：

- `AudioSystem::Initialize()` 调用 `alcOpenDevice / alcCreateContext / alcMakeContextCurrent` 创建输出上下文；
- 每个音源对应一个 OpenAL source；播放线程 (`AudioThreadFunction`) 定期检查已处理缓冲，把混合好的 16-bit PCM 推入 OpenAL 缓冲队列，保持流式播放；
- 音源支持位置、速度、循环、音量；监听者位置/朝向由当前相机的视图矩阵驱动，`AudioSystem::Update` 会同步；
- `LoadAudio()` 读取的是 WAV 文件（RIFF/WAVE 头，当前按 16-bit PCM 解析；不支持的格式会报错）；
- Android 端另有 OpenSL ES 输出路径（同文件内条件编译）。

## HRTF：从默认数据到 compute shader

`AudioSystem::Initialize()` 在无外部文件时会调用 `LoadHRTFData("")` 生成一组**默认的合成 HRTF 脉冲响应**（256 个采样，44.1kHz 约定），并默认启用 HRTF。`LoadHRTFData(filename)` 还支持读取特定格式的 HRTF 文件。

`renderer_compute.cpp` 里有一条专门为音频准备的 compute 管线：`hrtf.spv`。`shaders/audio/hrtf.slang` 接收：

- 输入/输出音频缓冲；
- HRTF 脉冲响应表；
- 监听者与声源的位置/朝向、采样数、输入/输出声道、距离衰减、Doppler 参数等。

shader 根据声源相对监听者的方位/仰角选择最近的 HRTF 位置，对音频做卷积，并应用距离衰减与混合。CPU 侧把音频任务交给后台线程 `audioThreadLoop` / `processAudioTask`，避免阻塞主线程。`SetHRTFCPUOnly(true)` 会被忽略，正常路径强制 GPU compute；代码里仍保留 renderer 不可用时的 CPU 回退分支（`forceGPUFallback` 是静态标志，当前没有赋值点）。


## HRTF shader：方向查找与卷积

表查找与卷积在 `shaders/audio/hrtf.slang` 中完成；当前实现用固定的 10°/15° 网格做最近邻查找，并在卷积循环里把 HRTF 长度限制到 32 个采样（源码自己标注为 simplified implementation）：

```slang title="shaders/audio/hrtf.slang（第 44–74 行：方向与最近 HRTF 索引）"
// Helper function to calculate the index of the closest HRTF in the dataset
uint FindClosestHRTF(float azimuth, float elevation) {
    // This is a simplified implementation
    // In a real implementation, this would find the closest HRTF in the dataset
    // based on the azimuth and elevation angles

    // Normalize azimuth to [0, 360) degrees
    azimuth = fmod(azimuth + 360.0, 360.0);

    // Clamp elevation to [-90, 90] degrees
    elevation = clamp(elevation, -90.0, 90.0);

    // Calculate indices based on a typical HRTF dataset layout
    // Assuming 10-degree resolution in azimuth and 15-degree in elevation
    uint azimuthIndex = uint(round(azimuth / 10.0)) % 36;
    uint elevationIndex = uint(round((elevation + 90.0) / 15.0)) % 13;

    // Calculate the final index
    return elevationIndex * 36 + azimuthIndex;
}

// Helper function to calculate azimuth and elevation angles
void CalculateAngles(float3 sourceDir, float3 listenerForward, float3 listenerUp, out float azimuth, out float elevation) {
    // Simplified angle calculation - directly use source direction
    // Calculate azimuth (horizontal angle) - angle around Y axis
    azimuth = atan2(sourceDir.x, -sourceDir.z) * 57.2957795; // Convert to degrees, negate z for correct orientation

    // Calculate elevation (vertical angle) - angle from horizontal plane
    float horizontalLength = sqrt(sourceDir.x * sourceDir.x + sourceDir.z * sourceDir.z);
    elevation = atan2(sourceDir.y, horizontalLength) * 57.2957795; // Convert to degrees
}
```

```slang title="shaders/audio/hrtf.slang（第 183–225 行：卷积循环）"
    // STAGE 4: HRTF CONVOLUTION LOOP WITH ULTRA-SAFE MEMORY ACCESS
    float leftConvolution = 0.0f;
    float rightConvolution = 0.0f;
    uint convolutionSamples = 0;

    if (hrtfIndexValid && hrtfDataValid && params.hrtfSize > 0) {
        // Calculate base offsets for this HRTF position
        uint leftChannelBase = hrtfIndex * params.hrtfSize * 2;
        uint rightChannelBase = leftChannelBase + params.hrtfSize;
        uint maxHrtfBufferSize = params.numHrtfPositions * params.hrtfSize * 2;

        // Limit convolution size for safety and performance
        uint safeHrtfSize = min(params.hrtfSize, 32u); // Limit to 32 samples for safety

        // HRTF Convolution loop with ultra-safe bounds checking
        for (uint i = 0; i < safeHrtfSize; i++) {
            // Check if we can access the input audio sample
            if (index >= i) {
                uint inputIndex = index - i;

                // Ultra-safe input buffer bounds check
                if (inputIndex < uint(params.sampleCount) && inputIndex < 1024) {
                    float audioSample = inputAudioBuffer[inputIndex];

                    // Calculate HRTF sample indices with bounds checking
                    uint leftHrtfIndex = leftChannelBase + i;
                    uint rightHrtfIndex = rightChannelBase + i;

                    // Ultra-safe HRTF buffer bounds check
                    if (leftHrtfIndex < maxHrtfBufferSize && rightHrtfIndex < maxHrtfBufferSize &&
                        leftHrtfIndex < 500000 && rightHrtfIndex < 500000) {

                        float leftHrtfSample = hrtfData[leftHrtfIndex];
                        float rightHrtfSample = hrtfData[rightHrtfIndex];

                        // Apply convolution
                        leftConvolution += audioSample * leftHrtfSample;
                        rightConvolution += audioSample * rightHrtfSample;
                        convolutionSamples++;
                    }
                }
            }
        }
```
> [!NOTE] 音频代码的边界
> 这不是一个成熟的商用音频中间件：没有 HRTF 数据集质量保证、没有遮挡/混响空间（除了 shader 参数里的简单混响混合）、WAV 解析器也相对简单。角色与场景中的调试 ping 源才是主要演示内容。修改时优先保证“不阻塞主线程、听者与相机同步、失败不崩”。
