"""为可分发版本合成双声部的追逐结尾音效，沿用骨骼动画的节奏。"""
import sys
import wave
import numpy as np

rate = 44100
audio = np.zeros((round(14.42 * rate), 2))
rng = np.random.default_rng(11)
for voice, pitch in enumerate((217, 311)):
    for start, count in [(0.18, 2), (1.32, 3), (2.05, 6), (3.85, 7), (5.58, 8),
                         (7.9, 5), (9.26, 8), (11.52, 3), (12.56, 5)]:
        for i in range(count):
            offset = round((start + .059 * voice + i * .213 + rng.uniform(-.013, .013)) * rate)
            t = np.arange(int(rate * .19)) / rate
            u = t / .19
            freq = pitch * rng.uniform(.92, 1.11) * (1.2 + .26 * np.sin(5*u) - .42*u)
            phase = np.cumsum(freq) * (2*np.pi/rate)
            voice_tone = sum(np.sin(k*phase) * (np.exp(-((freq*k-780)/255)**2)
                             + .46*np.exp(-((freq*k-1250)/215)**2) + .72/k) for k in range(1,10))
            breath = rng.normal(size=len(t)) * .27 * np.exp(-u*7)
            note = (voice_tone + breath) * np.sin(np.pi * u)**1.6 * np.exp(-u*1.55)
            audio[offset:offset+len(t)] += note[:,None] * np.array([1,.61] if voice else [.59,1]) * (.23 if start<1 else 1)
with wave.open(sys.argv[1], 'wb') as output:
    output.setparams((2, 2, rate, 0, 'NONE', 'not compressed'))
    output.writeframes((audio * (27700 / np.abs(audio).max())).astype('<i2').tobytes())
