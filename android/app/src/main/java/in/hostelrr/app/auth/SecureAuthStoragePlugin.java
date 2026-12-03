package in.hostelrr.app.auth;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "SecureAuthStorage")
public class SecureAuthStoragePlugin extends Plugin {
    private static final String PREFS_NAME = "hostelrr_secure_auth";
    private static final String KEY_ALIAS = "hostelrr.auth.storage.key.v1";
    private static final byte FORMAT_VERSION = 2;
    private static final int GCM_TAG_BITS = 128;
    private static final int GCM_IV_BYTES = 12;

    @PluginMethod
    public void get(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("Storage key is required", "INVALID_KEY");
            return;
        }
        try {
            String encrypted = preferences().getString(preferenceKey(key), null);
            JSObject result = new JSObject();
            result.put("value", encrypted == null ? null : decrypt(key, encrypted));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not read encrypted auth data", "SECURE_STORAGE_READ_FAILED", error);
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || key.isEmpty() || value == null) {
            call.reject("Storage key and value are required", "INVALID_STORAGE_ENTRY");
            return;
        }
        try {
            boolean saved = preferences().edit().putString(preferenceKey(key), encrypt(key, value)).commit();
            if (!saved) throw new IllegalStateException("Encrypted auth data was not committed");
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not write encrypted auth data", "SECURE_STORAGE_WRITE_FAILED", error);
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("Storage key is required", "INVALID_KEY");
            return;
        }
        boolean removed = preferences().edit().remove(preferenceKey(key)).commit();
        if (removed) call.resolve();
        else call.reject("Could not remove encrypted auth data", "SECURE_STORAGE_REMOVE_FAILED");
    }

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences(PREFS_NAME, android.content.Context.MODE_PRIVATE);
    }

    private String preferenceKey(String key) {
        return Base64.encodeToString(key.getBytes(StandardCharsets.UTF_8), Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }

    private SecretKey secretKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        java.security.Key existing = keyStore.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;

        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build());
        return generator.generateKey();
    }

    private String encrypt(String key, String value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, secretKey());
        byte[] iv = cipher.getIV();
        if (iv == null || iv.length != GCM_IV_BYTES) throw new IllegalStateException("Unexpected AES-GCM IV size");
        cipher.updateAAD(key.getBytes(StandardCharsets.UTF_8));
        byte[] ciphertext = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        ByteBuffer payload = ByteBuffer.allocate(1 + iv.length + ciphertext.length);
        payload.put(FORMAT_VERSION).put(iv).put(ciphertext);
        return Base64.encodeToString(payload.array(), Base64.NO_WRAP);
    }

    private String decrypt(String key, String encoded) throws Exception {
        byte[] payload = Base64.decode(encoded, Base64.NO_WRAP);
        if (payload.length < 1 + GCM_IV_BYTES + 16 || payload[0] != FORMAT_VERSION) {
            throw new IllegalArgumentException("Encrypted auth data has an unsupported format");
        }
        byte[] iv = new byte[GCM_IV_BYTES];
        byte[] ciphertext = new byte[payload.length - 1 - iv.length];
        System.arraycopy(payload, 1, iv, 0, iv.length);
        System.arraycopy(payload, 1 + iv.length, ciphertext, 0, ciphertext.length);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
        cipher.updateAAD(key.getBytes(StandardCharsets.UTF_8));
        return new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
    }
}
