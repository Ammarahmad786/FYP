import numpy as np
import torch

from app import matte, separate


class FakeSession:
    """Stands in for the matting model: the left half is the person, and memory counts the frames."""

    def run(self, _outputs, feed):
        _, _, h, w = feed["src"].shape
        pha = np.zeros((1, 1, h, w), np.float32)
        pha[..., : w // 2] = 1
        return [pha, *[feed[f"r{i}i"] + 1 for i in range(1, 5)]]


def test_the_matte_is_full_size_and_remembers_earlier_frames(monkeypatch):
    monkeypatch.setattr(matte, "_load", lambda: FakeSession())
    matter = matte.Matter()
    frame = np.zeros((90, 160, 3), np.uint8)
    matter(frame)
    alpha = matter(frame)
    assert alpha.shape == (90, 160) and alpha.dtype == np.uint8
    assert (alpha[:, :80] == 255).all() and (alpha[:, 80:] == 0).all()
    assert matter.memory[0].item() == 2
    matter.reset()
    assert matter.memory[0].item() == 0


def test_speech_and_the_rest_add_back_up_with_no_seams(monkeypatch):
    # A model that calls exactly half of what it hears "vocals".
    monkeypatch.setattr(separate, "_load", lambda: lambda x: torch.stack([x * 0, x * 0, x * 0.5, x * 0.5], dim=1))
    n = int(separate.RATE * 23.5)  # three overlapping pieces
    tone = 0.3 * np.sin(2 * np.pi * 220 * np.arange(n) / separate.RATE)
    mix = np.stack([tone, tone]).astype(np.float32)
    seen = []
    speech, rest = separate.split(mix, seen.append)
    assert speech.shape == mix.shape and seen[-1] == 1
    assert np.allclose(speech + rest, mix, atol=1e-5)
    assert np.allclose(speech, mix / 2, atol=1e-4)


def test_silence_has_no_speech_in_it(monkeypatch):
    monkeypatch.setattr(separate, "_load", lambda: None)
    speech, rest = separate.split(np.zeros((2, 1000), np.float32))
    assert not speech.any() and not rest.any()
