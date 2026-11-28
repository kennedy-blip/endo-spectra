package com.endospectra.plugins;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Build;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * EndoTremorVoicePlugin — Java 17 Capacitor plugin.
 *
 * 1) Hardware 3-axis IMU: Sensor.TYPE_LINEAR_ACCELERATION + Sensor.TYPE_GYROSCOPE
 *    at up to 200 Hz (SENSOR_DELAY_FASTEST / delay 5000 µs) for thyrotoxic 8–12 Hz
 *    fine postural tremor power-spectral-density capture (10 s epochs).
 *
 * 2) Unprocessed bio-acoustic microphone: AudioRecord AudioSource.UNPROCESSED
 *    (fallback VOICE_RECOGNITION) at 48000 Hz 16-bit mono PCM for hypothyroid
 *    vocal-fold myxedema f0 / jitter / shimmer / HNR analysis (5 s epochs).
 *
 * Web-side Welch PSD & acoustic perturbation analysis runs in
 * src/engines/thyroidSpinaBiometricEngine.js; this plugin streams raw samples.
 */
@CapacitorPlugin(
        name = "EndoTremorVoice",
        permissions = {
                @Permission(
                        alias = "sensors",
                        strings = { Manifest.permission.HIGH_SAMPLING_RATE_SENSORS }
                ),
                @Permission(
                        alias = "audio",
                        strings = { Manifest.permission.RECORD_AUDIO }
                )
        }
)
public class EndoTremorVoicePlugin extends Plugin implements SensorEventListener {

    private static final String TAG = "EndoTremorVoice";
    public static final int TARGET_SAMPLE_RATE = 200;       // Hz IMU
    public static final int AUDIO_SAMPLE_RATE = 48000;      // Hz PCM
    public static final int AUDIO_CHANNELS = 1;
    public static final int AUDIO_BITS = 16;

    private SensorManager sensorManager;
    private Sensor accelSensor;
    private Sensor gyroSensor;
    private final AtomicBoolean imuRecording = new AtomicBoolean(false);
    private final ArrayDeque<float[]> accelRing = new ArrayDeque<>();
    private final ArrayDeque<float[]> gyroRing = new ArrayDeque<>();
    private int imuEpochSamples = 0;
    private int imuTargetSamples = 0;
    private PluginCall pendingImuCall;

    private AudioRecord audioRecord;
    private Thread audioThread;
    private final AtomicBoolean audioRecording = new AtomicBoolean(false);
    private final List<Short> pcmBuffer = new ArrayList<>();
    private int audioTargetSamples = 0;
    private PluginCall pendingAudioCall;

    private String audioPermission = null;

    @Override
    public void load() {
        sensorManager = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        if (sensorManager != null) {
            accelSensor = sensorManager.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION);
            gyroSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE);
        }
    }

    // ── Capability / readiness ──────────────────────────────────────────────

    @PluginMethod
    public void getSensorStatus(PluginCall call) {
        JSObject out = new JSObject();
        boolean hasAccel = accelSensor != null;
        boolean hasGyro = gyroSensor != null;
        boolean hasMic = hasMicrophoneCapability();
        out.put("accelerometer", hasAccel);
        out.put("gyroscope", hasGyro);
        out.put("microphone", hasMic);
        out.put("highRate", Build.VERSION.SDK_INT >= 31 || hasAccel);
        out.put("linearAcceleration", hasAccel);
        out.put("unprocessedAudio", Build.VERSION.SDK_INT >= 24);
        out.put("targetSampleRate", TARGET_SAMPLE_RATE);
        out.put("audioSampleRate", AUDIO_SAMPLE_RATE);
        out.put("activeImu", imuRecording.get());
        out.put("activeAudio", audioRecording.get());
        call.resolve(out);
    }

    private boolean hasMicrophoneCapability() {
        return getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_MICROPHONE);
    }

    private boolean hasAudioPermission() {
        Activity activity = getActivity();
        return activity != null &&
                activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) ==
                        PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasSensorPermission() {
        // HIGH_SAMPLING_RATE_SENSORS is runtime-enforced only on API 31+
        if (Build.VERSION.SDK_INT < 31) return true;
        Activity activity = getActivity();
        return activity != null &&
                activity.checkSelfPermission(Manifest.permission.HIGH_SAMPLING_RATE_SENSORS) ==
                        PackageManager.PERMISSION_GRANTED;
    }

    // ── IMU tremor capture ──────────────────────────────────────────────────

    @PluginMethod
    public void startTremorCapture(PluginCall call) {
        if (accelSensor == null) {
            JSObject err = new JSObject();
            err.put("message", "No linear-acceleration sensor — use 1-Tap Simulator in the UI.");
            err.put("code", "SENSOR_UNAVAILABLE");
            call.reject("SENSOR_UNAVAILABLE", err.toString());
            return;
        }
        if (!hasSensorPermission()) {
            pendingImuCall = call;
            requestPermissionForAlias("sensors", call, "sensorPermissionCallback");
            return;
        }
        beginImuCapture(call);
    }

    @PermissionCallback
    private void sensorPermissionCallback(PluginCall call) {
        if (hasSensorPermission()) {
            beginImuCapture(call);
        } else {
            call.reject("HIGH_SAMPLING_RATE_SENSORS permission denied — RESTRICTED");
        }
    }

    private void beginImuCapture(PluginCall call) {
        Integer seconds = call.getInt("seconds", 10);
        if (seconds == null) seconds = 10;
        seconds = Math.max(3, Math.min(30, seconds));

        imuTargetSamples = seconds * TARGET_SAMPLE_RATE;
        accelRing.clear();
        gyroRing.clear();
        imuEpochSamples = 0;
        pendingImuCall = call;
        imuRecording.set(true);

        // 5000 µs = 200 Hz nominal delay; some devices clamp to ~50 Hz in doze
        sensorManager.registerListener(this, accelSensor, 5000);
        if (gyroSensor != null) {
            sensorManager.registerListener(this, gyroSensor, 5000);
        }

        JSObject started = new JSObject();
        started.put("status", "CAPTURING");
        started.put("sampleRate", TARGET_SAMPLE_RATE);
        started.put("seconds", seconds);
        started.put("targetSamples", imuTargetSamples);
        call.resolve(started);
    }

    @PluginMethod
    public void stopTremorCapture(PluginCall call) {
        imuRecording.set(false);
        if (sensorManager != null) {
            sensorManager.unregisterListener(this);
        }
        JSObject out = buildImuResult();
        if (pendingImuCall != null) {
            pendingImuCall.resolve(out);
            pendingImuCall = null;
        }
        call.resolve(out);
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (!imuRecording.get()) return;
        if (event.sensor.getType() == Sensor.TYPE_LINEAR_ACCELERATION) {
            accelRing.addLast(new float[]{event.values[0], event.values[1], event.values[2]});
            imuEpochSamples++;
        } else if (event.sensor.getType() == Sensor.TYPE_GYROSCOPE) {
            gyroRing.addLast(new float[]{event.values[0], event.values[1], event.values[2]});
        }
        if (imuEpochSamples >= imuTargetSamples) {
            imuRecording.set(false);
            if (sensorManager != null) sensorManager.unregisterListener(this);
            JSObject result = buildImuResult();
            if (pendingImuCall != null) {
                pendingImuCall.resolve(result);
                pendingImuCall = null;
            }
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {
        // no-op: hardware accuracy shifts logged by OS only
    }

    private JSObject buildImuResult() {
        JSObject out = new JSObject();
        JSONArray ax = new JSONArray();
        JSONArray ay = new JSONArray();
        JSONArray az = new JSONArray();
        JSONArray gx = new JSONArray();
        JSONArray gy = new JSONArray();
        JSONArray gz = new JSONArray();
        int n = 0;
        try {
            for (float[] s : accelRing) {
                ax.put((double) s[0]);
                ay.put((double) s[1]);
                az.put((double) s[2]);
                n++;
            }
            for (float[] s : gyroRing) {
                gx.put((double) s[0]);
                gy.put((double) s[1]);
                gz.put((double) s[2]);
            }
        } catch (org.json.JSONException e) {
            Log.e(TAG, "IMU serialization failed", e);
        }
        out.put("status", "COMPLETE");
        out.put("sampleRate", TARGET_SAMPLE_RATE);
        out.put("sampleCount", n);
        out.put("ax", ax);
        out.put("ay", ay);
        out.put("az", az);
        out.put("gx", gx);
        out.put("gy", gy);
        out.put("gz", gz);
        out.put("band", "8.0-12.5Hz");
        return out;
    }

    // ── Vocal-fold myxedema acoustic capture ────────────────────────────────

    @PluginMethod
    public void startPhonationCapture(PluginCall call) {
        if (!hasAudioPermission()) {
            pendingAudioCall = call;
            requestPermissionForAlias("audio", call, "audioPermissionCallback");
            return;
        }
        beginAudioCapture(call);
    }

    @PermissionCallback
    private void audioPermissionCallback(PluginCall call) {
        if (hasAudioPermission()) {
            beginAudioCapture(call);
        } else {
            call.reject("RECORD_AUDIO permission denied — RESTRICTED");
        }
    }

    private void beginAudioCapture(PluginCall call) {
        Integer seconds = call.getInt("seconds", 5);
        if (seconds == null) seconds = 5;
        seconds = Math.max(2, Math.min(15, seconds));
        audioTargetSamples = seconds * AUDIO_SAMPLE_RATE;
        pcmBuffer.clear();
        pendingAudioCall = call;

        int minBuf = AudioRecord.getMinBufferSize(AUDIO_SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        int source = MediaRecorder.AudioSource.UNPROCESSED;
        try {
            audioRecord = new AudioRecord(source, AUDIO_SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
                    Math.max(minBuf, AUDIO_SAMPLE_RATE * 2));
        } catch (IllegalArgumentException e) {
            // Some OEMs reject UNPROCESSED — fall back to VOICE_RECOGNITION (mild AGC)
            source = MediaRecorder.AudioSource.VOICE_RECOGNITION;
            audioRecord = new AudioRecord(source, AUDIO_SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
                    Math.max(minBuf, AUDIO_SAMPLE_RATE * 2));
        }

        if (audioRecord.getState() != AudioRecord.STATE_INITIALIZED) {
            call.reject("AUDIO_RECORD_INIT_FAILED");
            return;
        }

        audioRecording.set(true);
        audioThread = new Thread(() -> {
            short[] chunk = new short[2048];
            audioRecord.startRecording();
            while (audioRecording.get()) {
                int read = audioRecord.read(chunk, 0, chunk.length);
                if (read > 0) {
                    synchronized (pcmBuffer) {
                        for (int i = 0; i < read; i++) pcmBuffer.add(chunk[i]);
                        if (pcmBuffer.size() >= audioTargetSamples) {
                            audioRecording.set(false);
                        }
                    }
                }
            }
            audioRecord.stop();
            audioRecord.release();
            audioRecord = null;
            JSObject result = buildAudioResult();
            if (pendingAudioCall != null) {
                pendingAudioCall.resolve(result);
                pendingAudioCall = null;
            }
        }, "endo-audio-capture");
        audioThread.start();

        JSObject started = new JSObject();
        started.put("status", "CAPTURING");
        started.put("sampleRate", AUDIO_SAMPLE_RATE);
        started.put("seconds", seconds);
        started.put("encoding", "PCM_16BIT_MONO");
        started.put("source", source == MediaRecorder.AudioSource.UNPROCESSED ? "UNPROCESSED" : "VOICE_RECOGNITION");
        call.resolve(started);
    }

    @PluginMethod
    public void stopPhonationCapture(PluginCall call) {
        audioRecording.set(false);
        JSObject out = buildAudioResult();
        if (pendingAudioCall != null) {
            pendingAudioCall.resolve(out);
            pendingAudioCall = null;
        }
        call.resolve(out);
    }

    private JSObject buildAudioResult() {
        JSObject out = new JSObject();
        JSONArray pcm = new JSONArray();
        int n;
        synchronized (pcmBuffer) {
            n = pcmBuffer.size();
            // Downsample to 16 kHz for UI acoustic analysis (24 kHz→16 kHz not needed; 48k→16k stride 3)
            int stride = 3;
            try {
                for (int i = 0; i < n; i += stride) {
                    pcm.put((int) pcmBuffer.get(i));
                }
            } catch (Exception e) {
                Log.e(TAG, "PCM serialization failed", e);
            }
        }
        out.put("status", "COMPLETE");
        out.put("nativeSampleRate", AUDIO_SAMPLE_RATE);
        out.put("analysisSampleRate", AUDIO_SAMPLE_RATE / 3);
        out.put("nativeSampleCount", n);
        out.put("pcm16", pcm);
        out.put("targetBand", "f0/jitter/shimmer/HNR");
        return out;
    }

    // ── Haptics helper ──────────────────────────────────────────────────────

    @PluginMethod
    public void vibrate(PluginCall call) {
        Integer ms = call.getInt("ms", 35);
        if (ms == null) ms = 35;
        android.os.Vibrator vibrator;
        if (Build.VERSION.SDK_INT >= 31) {
            android.os.VibratorManager vm = (android.os.VibratorManager)
                    getContext().getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            vibrator = vm != null ? vm.getDefaultVibrator() : null;
        } else {
            vibrator = (android.os.Vibrator)
                    getContext().getSystemService(Context.VIBRATOR_SERVICE);
        }
        if (vibrator != null && vibrator.hasVibrator()) {
            vibrator.vibrate(android.os.VibrationEffect.createOneShot(
                    ms, android.os.VibrationEffect.DEFAULT_AMPLITUDE));
        }
        JSObject out = new JSObject();
        out.put("vibrated", true);
        out.put("ms", ms);
        call.resolve(out);
    }

    private String fmt(double v) {
        return String.format(Locale.US, "%.5f", v);
    }

    static {
        // ByteBuffer little-endian helper retained for native PCM bridging
        ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN);
    }
}
