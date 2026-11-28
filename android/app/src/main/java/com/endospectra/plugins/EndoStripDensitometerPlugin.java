package com.endospectra.plugins;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.ImageFormat;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Log;
import android.util.Size;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.nio.ByteBuffer;
import java.util.Collections;
import java.util.List;

/**
 * EndoStripDensitometerPlugin — Java 17 Capacitor plugin.
 *
 * Camera2 manual-control lateral-flow strip reader:
 *  - CONTROL_AWB_LOCK (manual white balance) for D65-calibrated reflectance
 *  - CONTROL_AE_LOCK (manual exposure) for stable I0 / IT / IC densitometry
 *  - Calibrated LED torch (FLASH_MODE_TORCH) at fixed intensity
 *  - Sub-pixel Test/Control line reflectance profiling across the nitrocellulose
 *    membrane → T/C ratio streaming to the WebGL2 densitometer lens.
 *
 * The WebGL2 shader (lh_tirads_densitometer_lens.glsl) integrates
 * T/C = ln(I0/IT) / ln(I0/IC); this plugin delivers locked frames + ROI profiles.
 */
@CapacitorPlugin(
        name = "EndoStripDensitometer",
        permissions = {
                @Permission(
                        alias = "camera",
                        strings = { Manifest.permission.CAMERA }
                ),
                @Permission(
                        alias = "flash",
                        strings = { Manifest.permission.CAMERA } // torch requires camera on all APIs
                )
        }
)
public class EndoStripDensitometerPlugin extends Plugin {

    private static final String TAG = "EndoStripDensitometer";
    private static final int IMAGE_READERS = 2;

    private CameraManager cameraManager;
    private String cameraId;
    private CameraDevice cameraDevice;
    private CameraCaptureSession captureSession;
    private ImageReader imageReader;
    private HandlerThread backgroundThread;
    private Handler backgroundHandler;
    private CaptureRequest.Builder previewRequestBuilder;
    private boolean torchOn = false;
    private boolean awbLocked = false;
    private boolean aeLocked = false;
    private int imageCounter = 0;
    private PluginCall pendingFrameCall;

    // ROI rectangles (normalized 0..1): test line then control line
    private float[] testRoi = {0.33f, 0.20f, 0.10f, 0.60f};
    private float[] controlRoi = {0.67f, 0.20f, 0.10f, 0.60f};

    @Override
    public void load() {
        cameraManager = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
        try {
            String[] ids = cameraManager.getCameraIdList();
            if (ids.length > 0) {
                // Prefer back camera
                for (String id : ids) {
                    CameraCharacteristics ch = cameraManager.getCameraCharacteristics(id);
                    Integer facing = ch.get(CameraCharacteristics.LENS_FACING);
                    if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) {
                        cameraId = id;
                        break;
                    }
                }
                if (cameraId == null) cameraId = ids[0];
            }
        } catch (CameraAccessException e) {
            Log.e(TAG, "camera id enumeration failed", e);
        }
    }

    @PluginMethod
    public void getCameraStatus(PluginCall call) {
        JSObject out = new JSObject();
        boolean granted = hasCameraPermission();
        out.put("cameraPermission", granted ? "ACTIVE" : "RESTRICTED");
        out.put("cameraId", cameraId);
        out.put("torch", granted && torchOn);
        out.put("awbLock", awbLocked);
        out.put("aeLock", aeLocked);
        out.put("hardware", cameraId != null);
        if (cameraId != null && granted) {
            try {
                CameraCharacteristics ch = cameraManager.getCameraCharacteristics(cameraId);
                Boolean flash = ch.get(CameraCharacteristics.FEATURE_FLASH_INFO_AVAILABLE);
                out.put("flashAvailable", flash != null && flash);
                StreamConfigurationMap map = ch.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
                if (map != null) {
                    Size[] sizes = map.getOutputSizes(ImageFormat.YUV_420_888);
                    out.put("yuvSizes", sizes != null ? sizes.length : 0);
                }
                int[] aeRanges = ch.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_RANGES);
                out.put("aeRange", aeRanges != null ? aeRanges.length : 0);
            } catch (CameraAccessException e) {
                out.put("error", e.getMessage());
            }
        }
        JSArray targetRoi = new JSArray();
        try {
            targetRoi.put((double) testRoi[0]);
            targetRoi.put((double) testRoi[1]);
            targetRoi.put((double) controlRoi[0]);
            targetRoi.put((double) controlRoi[1]);
        } catch (org.json.JSONException ignored) { }
        out.put("targetRoi", targetRoi);
        call.resolve(out);
    }

    private boolean hasCameraPermission() {
        Activity activity = getActivity();
        return activity != null &&
                activity.checkSelfPermission(Manifest.permission.CAMERA) ==
                        PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void startDensitometry(PluginCall call) {
        if (!hasCameraPermission()) {
            requestPermissionForAlias("camera", call, "cameraPermissionCallback");
            return;
        }
        openCameraAndCapture(call);
    }

    @PermissionCallback
    private void cameraPermissionCallback(PluginCall call) {
        if (hasCameraPermission()) {
            openCameraAndCapture(call);
        } else {
            call.reject("CAMERA permission denied — RESTRICTED");
        }
    }

    private void openCameraAndCapture(PluginCall call) {
        if (cameraId == null) {
            call.reject("NO_CAMERA_HARDWARE");
            return;
        }
        pendingFrameCall = call;
        startBackgroundThread();
        try {
            Integer width = call.getInt("width", 1280);
            Integer height = call.getInt("height", 960);
            if (width == null) width = 1280;
            if (height == null) height = 960;

            imageReader = ImageReader.newInstance(width, height, ImageFormat.YUV_420_888, IMAGE_READERS);
            imageReader.setOnImageAvailableListener(reader -> {
                Image image = reader.acquireLatestImage();
                if (image == null) return;
                imageCounter++;
                // Only resolve on a settled frame (AWB/AE need a few frames to converge)
                if (imageCounter >= 4 && pendingFrameCall != null) {
                    JSObject frame = extractStripFrame(image);
                    PluginCall pc = pendingFrameCall;
                    pendingFrameCall = null;
                    pc.resolve(frame);
                }
                image.close();
            }, backgroundHandler);

            cameraManager.openCamera(cameraId, new CameraDevice.StateCallback() {
                @Override
                public void onOpened(CameraDevice camera) {
                    cameraDevice = camera;
                    try {
                        previewRequestBuilder =
                                camera.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
                        previewRequestBuilder.addTarget(imageReader.getSurface());

                        // ── Manual AWB lock (D65 reflectance stability) ──
                        previewRequestBuilder.set(CaptureRequest.CONTROL_AWB_MODE,
                                CaptureRequest.CONTROL_AWB_MODE_OFF);
                        // Fixed gains approximating D65 daylight (R/B calibrated in UI)
                        previewRequestBuilder.set(CaptureRequest.COLOR_CORRECTION_GAINS,
                                new android.util.Rational[] {
                                        new android.util.Rational(210, 100),
                                        new android.util.Rational(100, 100),
                                        new android.util.Rational(100, 100),
                                        new android.util.Rational(100, 100)
                                });
                        awbLocked = true;

                        // ── Manual AE lock (fixed exposure for I0 baseline) ──
                        previewRequestBuilder.set(CaptureRequest.CONTROL_AE_MODE,
                                CaptureRequest.CONTROL_AE_MODE_ON);
                        previewRequestBuilder.set(CaptureRequest.CONTROL_AE_LOCK, true);
                        aeLocked = true;

                        // ── Calibrated LED torch ──
                        previewRequestBuilder.set(CaptureRequest.FLASH_MODE,
                                CaptureRequest.FLASH_MODE_TORCH);
                        torchOn = true;

                        camera.createCaptureSession(
                                Collections.singletonList(imageReader.getSurface()),
                                new CameraCaptureSession.StateCallback() {
                                    @Override
                                    public void onConfigured(CameraCaptureSession session) {
                                        captureSession = session;
                                        try {
                                            session.setRepeatingRequest(
                                                    previewRequestBuilder.build(), null, backgroundHandler);
                                        } catch (CameraAccessException e) {
                                            Log.e(TAG, "repeating request failed", e);
                                        }
                                    }

                                    @Override
                                    public void onConfigureFailed(CameraCaptureSession session) {
                                        if (pendingFrameCall != null) {
                                            pendingFrameCall.reject("SESSION_CONFIG_FAILED");
                                            pendingFrameCall = null;
                                        }
                                    }
                                },
                                backgroundHandler);
                    } catch (CameraAccessException e) {
                        if (pendingFrameCall != null) {
                            pendingFrameCall.reject("CAMERA_ACCESS", e.getMessage());
                            pendingFrameCall = null;
                        }
                    }
                }

                @Override
                public void onDisconnected(CameraDevice camera) {
                    camera.close();
                    cameraDevice = null;
                }

                @Override
                public void onError(CameraDevice camera, int error) {
                    camera.close();
                    cameraDevice = null;
                    if (pendingFrameCall != null) {
                        pendingFrameCall.reject("CAMERA_ERROR_" + error);
                        pendingFrameCall = null;
                    }
                }
            }, backgroundHandler);
        } catch (CameraAccessException | SecurityException e) {
            call.reject("OPEN_CAMERA_FAILED", e.getMessage());
        }
    }

    /**
     * Extract Y-plane luma profile across the strip, compute sub-pixel
     * Test/Control band reflectance and the T/C densitometry ratio.
     */
    private JSObject extractStripFrame(Image image) {
        JSObject out = new JSObject();
        try {
            Image.Plane[] planes = image.getPlanes();
            ByteBuffer yBuf = planes[0].getBuffer();
            int width = image.getWidth();
            int height = image.getHeight();
            int rowStride = planes[0].getRowStride();
            int pixStride = planes[0].getPixelStride();

            // Column-mean luma profile (horizontal strip orientation)
            double[] profile = new double[width];
            int[] counts = new int[width];
            for (int y = 0; y < height; y += 2) {
                int rowOff = y * rowStride;
                for (int x = 0; x < width; x += 2) {
                    int idx = rowOff + x * pixStride;
                    if (idx < yBuf.limit()) {
                        int v = yBuf.get(idx) & 0xFF;
                        profile[x] += v;
                        counts[x]++;
                    }
                }
            }
            for (int x = 0; x < width; x++) {
                profile[x] = counts[x] > 0 ? profile[x] / counts[x] : 0;
            }

            // I0 = membrane background (90th percentile of profile)
            double[] sorted = profile.clone();
            java.util.Arrays.sort(sorted);
            double i0 = sorted[(int) (sorted.length * 0.90)];

            double iTest = bandMean(profile, testRoi, width);
            double iCtrl = bandMean(profile, controlRoi, width);

            double lnT = Math.log(Math.max(i0, 1) / Math.max(iTest, 1));
            double lnC = Math.log(Math.max(i0, 1) / Math.max(iCtrl, 1));
            double tc = lnC > 1e-5 ? lnT / lnC : 0;

            // Sub-pixel band centers via intensity-weighted centroid within ROIs
            double testCenter = centroid(profile, testRoi, width);
            double ctrlCenter = centroid(profile, controlRoi, width);

            JSArray profileArr = new JSArray();
            int stride = Math.max(1, width / 128);
            for (int x = 0; x < width; x += stride) {
                profileArr.put(profile[x]);
            }

            out.put("status", "FRAME_LOCKED");
            out.put("width", width);
            out.put("height", height);
            out.put("i0", i0);
            out.put("iT", iTest);
            out.put("iC", iCtrl);
            out.put("lnT", lnT);
            out.put("lnC", lnC);
            out.put("tc", tc);
            out.put("testCenterNorm", testCenter / width);
            out.put("controlCenterNorm", ctrlCenter / width);
            out.put("profile", profileArr);
            out.put("awbLocked", awbLocked);
            out.put("aeLocked", aeLocked);
            out.put("torch", torchOn);
            out.put("frameIndex", imageCounter);
        } catch (org.json.JSONException e) {
            Log.e(TAG, "frame serialization failed", e);
        } finally {
            // image closed by listener
        }
        return out;
    }

    private double bandMean(double[] profile, float[] roi, int width) {
        int x0 = (int) (roi[0] * width);
        int x1 = Math.min(width - 1, (int) ((roi[0] + roi[2]) * width));
        double sum = 0;
        int n = 0;
        for (int x = x0; x <= x1; x++) {
            sum += profile[x];
            n++;
        }
        return n > 0 ? sum / n : 0;
    }

    private double centroid(double[] profile, float[] roi, int width) {
        int x0 = (int) (roi[0] * width);
        int x1 = Math.min(width - 1, (int) ((roi[0] + roi[2]) * width));
        double num = 0, den = 0;
        double base = Double.MAX_VALUE;
        for (int x = x0; x <= x1; x++) base = Math.min(base, profile[x]);
        for (int x = x0; x <= x1; x++) {
            double w = Math.max(0, base + 60 - profile[x]); // darker band → more weight
            num += x * w;
            den += w;
        }
        return den > 0 ? num / den : (x0 + x1) / 2.0;
    }

    @PluginMethod
    public void setTorch(PluginCall call) {
        Boolean on = call.getBoolean("on", true);
        if (on == null) on = true;
        if (captureSession != null && previewRequestBuilder != null) {
            try {
                previewRequestBuilder.set(CaptureRequest.FLASH_MODE,
                        on ? CaptureRequest.FLASH_MODE_TORCH : CaptureRequest.FLASH_MODE_OFF);
                captureSession.setRepeatingRequest(previewRequestBuilder.build(), null, backgroundHandler);
                torchOn = on;
            } catch (CameraAccessException e) {
                call.reject("TORCH_FAILED", e.getMessage());
                return;
            }
        } else {
            torchOn = on;
        }
        JSObject out = new JSObject();
        out.put("torch", torchOn);
        call.resolve(out);
    }

    @PluginMethod
    public void setRoi(PluginCall call) {
        JSArray test = call.getArray("test");
        JSArray ctrl = call.getArray("control");
        if (test != null && test.length() == 4) {
            try {
                for (int i = 0; i < 4; i++) testRoi[i] = (float) test.getDouble(i);
            } catch (Exception ignored) { }
        }
        if (ctrl != null && ctrl.length() == 4) {
            try {
                for (int i = 0; i < 4; i++) controlRoi[i] = (float) ctrl.getDouble(i);
            } catch (Exception ignored) { }
        }
        JSObject out = new JSObject();
        out.put("test", testRoi);
        out.put("control", controlRoi);
        call.resolve(out);
    }

    @PluginMethod
    public void stopDensitometry(PluginCall call) {
        try {
            if (captureSession != null) {
                captureSession.close();
                captureSession = null;
            }
            if (cameraDevice != null) {
                cameraDevice.close();
                cameraDevice = null;
            }
            if (imageReader != null) {
                imageReader.close();
                imageReader = null;
            }
        } catch (Exception e) {
            Log.w(TAG, "cleanup", e);
        }
        stopBackgroundThread();
        torchOn = false;
        awbLocked = false;
        aeLocked = false;
        imageCounter = 0;
        JSObject out = new JSObject();
        out.put("status", "STOPPED");
        call.resolve(out);
    }

    private void startBackgroundThread() {
        backgroundThread = new HandlerThread("endo-camera");
        backgroundThread.start();
        backgroundHandler = new Handler(backgroundThread.getLooper());
    }

    private void stopBackgroundThread() {
        if (backgroundThread != null) {
            backgroundThread.quitSafely();
            try {
                backgroundThread.join();
            } catch (InterruptedException ignored) { }
            backgroundThread = null;
            backgroundHandler = null;
        }
    }
}
