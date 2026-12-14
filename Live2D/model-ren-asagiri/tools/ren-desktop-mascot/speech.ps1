$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$encoding = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $encoding
[Console]::OutputEncoding = $encoding

try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $synthType = [Windows.Media.SpeechSynthesis.SpeechSynthesizer,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
    $streamType = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
    $text = [Console]::In.ReadToEnd()
    $voice = $synthType::AllVoices | Where-Object Language -eq 'ja-JP' | Select-Object -First 1
    if (!$voice) { throw 'A Japanese Windows speech voice (ja-JP) is required.' }

    $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and
        $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    } | Select-Object -First 1
    $synth = $synthType::new()
    try {
        $synth.Voice = $voice
        $task = $asTask.MakeGenericMethod($streamType).Invoke($null, @($synth.SynthesizeTextToStreamAsync($text)))
        if (!$task.Wait(16000)) { throw 'Speech synthesis timed out.' }
        $nativeStream = $task.Result
        $audio = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($nativeStream)
        try {
            $audio.CopyTo([Console]::OpenStandardOutput())
        } finally {
            $audio.Dispose()
            $nativeStream.Dispose()
        }
    } finally {
        $synth.Dispose()
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
