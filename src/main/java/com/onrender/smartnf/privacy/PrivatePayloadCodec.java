package com.onrender.smartnf.privacy;

import com.onrender.smartnf.health.HealthException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.*;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** AES-256-GCM with a per-write nonce and authenticated record identity. */
@Component
public final class PrivatePayloadCodec {
    private static final String PREFIX = "enc:v1:";
    private final Map<String, SecretKeySpec> keys;
    private final String active;
    private final SecureRandom random = new SecureRandom();

    public PrivatePayloadCodec(String active,String configured) {
        this(active,configured,false);
    }

    @Autowired
    public PrivatePayloadCodec(@Value("${SMARTNF_PRIVATE_ACTIVE_KEY:}") String active,
                               @Value("${SMARTNF_PRIVATE_KEYS:}") String configured,
                               @Value("${SMARTNF_PRIVATE_REQUIRED:false}") boolean required) {
        this.active = active.strip();
        var loaded = new HashMap<String, SecretKeySpec>();
        try {
            if (!configured.isBlank()) for (String entry : configured.split(",", -1)) {
                String[] parts = entry.strip().split("=", 2);
                if (parts.length != 2 || !parts[0].matches("[A-Za-z0-9_-]{1,24}"))
                    throw new IllegalArgumentException();
                byte[] bytes = Base64.getDecoder().decode(parts[1]);
                try {
                    if (bytes.length != 32 || loaded.putIfAbsent(parts[0], new SecretKeySpec(bytes, "AES")) != null)
                        throw new IllegalArgumentException();
                } finally { Arrays.fill(bytes, (byte) 0); }
            }
            if (required && loaded.isEmpty() || this.active.isEmpty() != loaded.isEmpty() || !this.active.isEmpty() && !loaded.containsKey(this.active))
                throw new IllegalArgumentException();
        } catch (IllegalArgumentException e) {
            // Configuration values may contain keys. Never include them in the exception.
            throw new IllegalStateException("SmartNF 개인자료 암호화 키 설정을 확인해 주세요.");
        }
        keys = Map.copyOf(loaded);
    }

    public boolean enabled() { return !active.isEmpty(); }
    public boolean isProtected(String value) { return value != null && value.startsWith(PREFIX); }

    public String protect(String value, String identity) {
        if (!enabled() || value == null) return value;
        byte[] nonce = new byte[12];
        random.nextBytes(nonce);
        try {
            byte[] encrypted = cipher(Cipher.ENCRYPT_MODE, active, nonce, identity)
                .doFinal(value.getBytes(StandardCharsets.UTF_8));
            return PREFIX + active + ":" + Base64.getUrlEncoder().withoutPadding().encodeToString(nonce)
                + ":" + Base64.getUrlEncoder().withoutPadding().encodeToString(encrypted);
        } catch (GeneralSecurityException e) { throw unavailable(); }
    }

    public String open(String stored, String identity) {
        if (!isProtected(stored)) return stored;
        String[] parts = stored.split(":", -1);
        if (parts.length != 5 || !keys.containsKey(parts[2])) throw unavailable();
        try {
            var base64 = Base64.getUrlDecoder();
            byte[] nonce = base64.decode(parts[3]);
            if (nonce.length != 12) throw unavailable();
            return new String(cipher(Cipher.DECRYPT_MODE, parts[2], nonce, identity)
                .doFinal(base64.decode(parts[4])), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IllegalArgumentException e) { throw unavailable(); }
    }

    private Cipher cipher(int mode, String key, byte[] nonce, String identity) throws GeneralSecurityException {
        var cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, keys.get(key), new GCMParameterSpec(128, nonce));
        cipher.updateAAD((PREFIX + key + ":" + identity).getBytes(StandardCharsets.UTF_8));
        return cipher;
    }

    public static HealthException unavailable() {
        return new HealthException(503,"저장된 개인자료의 보호 설정을 확인해 주세요.");
    }
}
