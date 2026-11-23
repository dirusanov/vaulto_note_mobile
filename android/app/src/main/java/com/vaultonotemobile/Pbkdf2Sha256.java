package com.vaultonotemobile;

import java.security.GeneralSecurityException;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * PBKDF2-HMAC-SHA256 over raw bytes (RFC 8018). Not SecretKeyFactory: its
 * char[] password API does not promise UTF-8 for non-ASCII passphrases, and the
 * key must be byte-identical to the JS implementation (src/crypto/pbkdf2Sha256.ts).
 * No Android imports, so it runs under plain `java` for the test vectors.
 */
public final class Pbkdf2Sha256 {
    private Pbkdf2Sha256() {}

    public static byte[] derive(byte[] password, byte[] salt, int iterations, int dkLen)
            throws GeneralSecurityException {
        if (iterations < 1) throw new IllegalArgumentException("iterations must be at least 1");
        if (dkLen < 1) throw new IllegalArgumentException("dkLen must be at least 1");
        Mac mac = Mac.getInstance("HmacSHA256");
        // SecretKeySpec refuses an empty key; HMAC with an empty key equals a
        // single zero byte padded to the block size, which is what it gets.
        mac.init(new SecretKeySpec(password.length == 0 ? new byte[] {0} : password, "HmacSHA256"));
        int hLen = mac.getMacLength();
        int blocks = (dkLen + hLen - 1) / hLen;
        byte[] out = new byte[dkLen];
        byte[] u = new byte[hLen];
        byte[] t = new byte[hLen];
        for (int block = 1; block <= blocks; block++) {
            mac.update(salt);
            mac.update(new byte[] {
                (byte) (block >>> 24), (byte) (block >>> 16), (byte) (block >>> 8), (byte) block,
            });
            mac.doFinal(u, 0);
            System.arraycopy(u, 0, t, 0, hLen);
            for (int i = 1; i < iterations; i++) {
                mac.update(u);
                mac.doFinal(u, 0);
                for (int j = 0; j < hLen; j++) t[j] ^= u[j];
            }
            int offset = (block - 1) * hLen;
            System.arraycopy(t, 0, out, offset, Math.min(hLen, dkLen - offset));
        }
        return out;
    }

    public static byte[] fromHex(String hex) {
        int length = hex.length();
        if (length % 2 != 0) throw new IllegalArgumentException("odd hex length");
        byte[] bytes = new byte[length / 2];
        for (int i = 0; i < length; i += 2) {
            int high = Character.digit(hex.charAt(i), 16);
            int low = Character.digit(hex.charAt(i + 1), 16);
            if (high < 0 || low < 0) throw new IllegalArgumentException("bad hex");
            bytes[i / 2] = (byte) ((high << 4) | low);
        }
        return bytes;
    }

    public static String toHex(byte[] bytes) {
        char[] digits = "0123456789abcdef".toCharArray();
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            out[i * 2] = digits[(bytes[i] >> 4) & 0xf];
            out[i * 2 + 1] = digits[bytes[i] & 0xf];
        }
        return new String(out);
    }
}
