// Minimal whisper.cpp runner for the STT benchmark.
//
// Mirrors the parameters the app passes through whisper.rn, so a WER measured
// here predicts what the phone produces. Reads 16 kHz mono PCM16 WAV and prints
// one JSON line: {"text":..., "ms":..., "avg_p":..., "language":...}.
//
// Build: see build.sh (links the whisper.xcframework from vaulto-note-mac).

#include <whisper/whisper.h>

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static float *read_wav(const char *path, int *n_out) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long size = ftell(f);
    fseek(f, 0, SEEK_SET);
    unsigned char *buf = malloc(size);
    if (fread(buf, 1, size, f) != (size_t)size) { fclose(f); free(buf); return NULL; }
    fclose(f);

    // Walk RIFF chunks to the "data" chunk; ffmpeg may add LIST before it.
    long pos = 12;
    while (pos + 8 <= size) {
        unsigned int len = buf[pos + 4] | buf[pos + 5] << 8 | buf[pos + 6] << 16 | (unsigned)buf[pos + 7] << 24;
        if (memcmp(buf + pos, "data", 4) == 0) {
            int n = (int)(len / 2);
            if (pos + 8 + (long)len > size) n = (int)((size - pos - 8) / 2);
            float *out = malloc(sizeof(float) * (n > 0 ? n : 1));
            const short *pcm = (const short *)(buf + pos + 8);
            for (int i = 0; i < n; i++) out[i] = pcm[i] / 32768.0f;
            free(buf);
            *n_out = n;
            return out;
        }
        pos += 8 + len + (len & 1);
    }
    free(buf);
    return NULL;
}

static void json_string(const char *s) {
    putchar('"');
    for (; *s; s++) {
        unsigned char c = (unsigned char)*s;
        if (c == '"' || c == '\\') { putchar('\\'); putchar(c); }
        else if (c == '\n') fputs("\\n", stdout);
        else if (c < 0x20) printf("\\u%04x", c);
        else putchar(c);
    }
    putchar('"');
}

static void log_silent(enum ggml_log_level level, const char *text, void *user) {
    (void)level; (void)text; (void)user;
}

int main(int argc, char **argv) {
    const char *model = NULL, *wav = NULL, *language = "auto", *prompt = NULL, *vad_model = NULL;
    int beam = 0, threads = 4, gpu = 1;
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "-m") && i + 1 < argc) model = argv[++i];
        else if (!strcmp(argv[i], "-f") && i + 1 < argc) wav = argv[++i];
        else if (!strcmp(argv[i], "-l") && i + 1 < argc) language = argv[++i];
        else if (!strcmp(argv[i], "--prompt") && i + 1 < argc) prompt = argv[++i];
        else if (!strcmp(argv[i], "--beam") && i + 1 < argc) beam = atoi(argv[++i]);
        else if (!strcmp(argv[i], "-t") && i + 1 < argc) threads = atoi(argv[++i]);
        else if (!strcmp(argv[i], "--vad-model") && i + 1 < argc) vad_model = argv[++i];
        else if (!strcmp(argv[i], "--cpu")) gpu = 0;
    }
    if (!model || !wav) {
        fprintf(stderr, "usage: whisper_eval -m model.bin -f audio.wav [-l ru] [--beam 5] [-t 4] [--prompt str] [--vad-model silero.bin] [--cpu]\n");
        return 2;
    }

    whisper_log_set(log_silent, NULL);

    int n = 0;
    float *samples = read_wav(wav, &n);
    if (!samples) { fprintf(stderr, "cannot read %s\n", wav); return 1; }

    struct whisper_context_params cp = whisper_context_default_params();
    cp.use_gpu = gpu;
    struct whisper_context *ctx = whisper_init_from_file_with_params(model, cp);
    if (!ctx) { fprintf(stderr, "cannot load %s\n", model); return 1; }

    struct whisper_full_params p = whisper_full_default_params(beam > 1 ? WHISPER_SAMPLING_BEAM_SEARCH : WHISPER_SAMPLING_GREEDY);
    if (beam > 1) p.beam_search.beam_size = beam;
    p.n_threads = threads;
    p.print_progress = false;
    p.print_realtime = false;
    p.print_timestamps = false;
    p.translate = false;
    p.language = language;
    p.initial_prompt = prompt;
    if (vad_model) {
        p.vad = true;
        p.vad_model_path = vad_model;
    }

    struct timespec t0, t1;
    clock_gettime(CLOCK_MONOTONIC, &t0);
    int rc = whisper_full(ctx, p, samples, n);
    clock_gettime(CLOCK_MONOTONIC, &t1);
    if (rc != 0) { fprintf(stderr, "whisper_full failed: %d\n", rc); return 1; }

    size_t cap = 1 << 16, len = 0;
    char *text = calloc(cap, 1);
    double psum = 0;
    int pn = 0;
    for (int s = 0; s < whisper_full_n_segments(ctx); s++) {
        const char *seg = whisper_full_get_segment_text(ctx, s);
        size_t l = strlen(seg);
        if (len + l + 1 >= cap) { cap = (len + l + 1) * 2; text = realloc(text, cap); }
        memcpy(text + len, seg, l + 1);
        len += l;
        for (int k = 0; k < whisper_full_n_tokens(ctx, s); k++) {
            if (whisper_full_get_token_id(ctx, s, k) >= whisper_token_eot(ctx)) continue;
            psum += whisper_full_get_token_p(ctx, s, k);
            pn++;
        }
    }
    int lang = whisper_full_lang_id(ctx);
    double ms = (t1.tv_sec - t0.tv_sec) * 1e3 + (t1.tv_nsec - t0.tv_nsec) / 1e6;

    fputs("{\"text\":", stdout);
    json_string(text);
    printf(",\"ms\":%.0f,\"audio_s\":%.2f,\"avg_p\":%.4f,\"language\":", ms, n / 16000.0, pn ? psum / pn : 0.0);
    json_string(lang >= 0 ? whisper_lang_str(lang) : language);
    puts("}");

    whisper_free(ctx);
    free(samples);
    free(text);
    return 0;
}
