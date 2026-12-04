"""
One-time generator for meditation MP3s using Microsoft Edge neural TTS (free, no API key).
Run: python scripts/generate_meditations.py
Output: public/meditations/<id>-<accent>-<voice>-<length>.mp3
Env: ONLY_IDS=a,b  ONLY_LENGTH=5|10  ONLY_ACCENT=us  SKIP_EXISTING=1  CONCURRENCY=n
"""
import asyncio
import os
import re
import subprocess
import tempfile
from pathlib import Path

import edge_tts

VOICES = {
    "us": {
        "female": "en-US-AvaMultilingualNeural",
        "male": "en-US-AndrewMultilingualNeural",
    },
    "gb": {
        "female": "en-GB-SoniaNeural",
        "male": "en-GB-RyanNeural",
    },
    "ie": {
        "female": "en-IE-EmilyNeural",
        "male": "en-IE-ConnorNeural",
    },
    "au": {
        "female": "en-AU-NatashaNeural",
        "male": "en-AU-WilliamNeural",
    },
}
# Neural voices sound most human close to their native prosody. Slowing them hard
# and dropping the pitch is what made the earlier renders sound synthetic, so the
# calm pacing now comes from real pauses between sentences instead.
RATE = "-8%"
PITCH = "+0Hz"
VOLUME = "+0%"
# Breath between sentences inside one spoken segment, like a human guide leaves.
SENTENCE_PAUSE = 1.1
SAMPLE_RATE = 24000
# Final polish on the whole track: cut rumble, soften the harsh TTS top end, add a
# faint small-room ambience so it doesn't sound like it came straight off a server,
# then level to a quiet, even loudness.
MASTER_FILTER = ",".join([
    "highpass=f=70",
    "lowpass=f=9000",
    "equalizer=f=4500:t=q:w=1.2:g=-3",
    "equalizer=f=180:t=q:w=1:g=1.5",
    "aecho=0.9:0.6:28|47:0.10|0.06",
    "loudnorm=I=-20:TP=-2:LRA=9",
])
ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "meditations"
# edge-tts (aiohttp) ignores HTTPS_PROXY unless told; pass it through when set.
PROXY = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy") or None

# Each meditation is a list of segments.
# A string segment is spoken text; an int segment is seconds of silence.
MEDITATIONS = {
    "mindfulness": {
        "title": "Mindfulness Meditation",
        "segments": [
            "Welcome to this five minute mindfulness meditation. Find a comfortable seated position, allow your hands to rest gently in your lap, and softly close your eyes.",
            10,
            "Take a slow, deep breath in through your nose. And gently exhale through your mouth.",
            14,
            "Bring your attention to the present moment. Notice the natural rhythm of your breath, without trying to change it.",
            20,
            "Now begin to notice any thoughts that arise. There is no need to push them away, and no need to follow them. Simply observe them, like clouds passing across an open sky.",
            22,
            "If you find yourself caught in a thought, gently acknowledge it, and return your attention to the breath.",
            20,
            "Notice the sensation of the air entering your nostrils. Cool on the inhale. Warmer on the exhale.",
            22,
            "Become aware of the sounds around you. Without labeling them as good or bad, simply let them rise and fall in your awareness.",
            22,
            "Notice any sensations in the body. Perhaps a slight tension in the shoulders, or a warmth in the hands. Acknowledge whatever is present, just as it is.",
            30,
            "Return now to the breath. This anchor is always here for you. Steady. Constant. Calm.",
            27,
            "When you feel ready, begin to deepen your breath. Wiggle your fingers and toes. And gently open your eyes, carrying this mindful awareness with you.",
            5,
        ],
    },
    "focused": {
        "title": "Focused Meditation",
        "segments": [
            "Welcome to this five minute focused meditation. Settle into a comfortable position, and softly close your eyes.",
            10,
            "Today we will train the mind by focusing on a single anchor: the breath.",
            10,
            "Begin by taking three slow, intentional breaths. In through the nose. Out through the mouth.",
            18,
            "Now allow the breath to return to its natural pace. Place your full attention on the sensation of breathing at the tip of your nose.",
            18,
            "Feel the cool air as it enters. Feel the warm air as it leaves.",
            22,
            "If your mind drifts, that is completely natural. Simply notice the wandering, and gently bring your focus back to the breath.",
            22,
            "Now count silently with each exhale. One. Two. Three. Up to ten. Then begin again at one.",
            28,
            "Continue counting at your own pace. If you lose count, simply start over, without frustration.",
            32,
            "Each return to the breath is the practice. Each return strengthens your focus, like a muscle.",
            26,
            "Now release the counting. Rest in the simple awareness of breathing.",
            22,
            "When you are ready, take one final, deeper breath. Open your eyes, and carry this clear, focused mind into your day.",
            5,
        ],
    },
    "loving-kindness": {
        "title": "Loving-Kindness Meditation",
        "segments": [
            "Welcome to this five minute loving-kindness meditation. Find a comfortable position, place a hand over your heart if you wish, and close your eyes.",
            6,
            "Take a few deep breaths, allowing your body to soften, and your heart to open.",
            10,
            "We begin by directing kindness toward ourselves. Silently repeat these phrases. May I be happy.",
            6,
            "May I be healthy.",
            6,
            "May I be safe.",
            6,
            "May I live with ease.",
            10,
            "Allow these wishes to settle into your body, like warm sunlight on your skin.",
            12,
            "Now bring to mind someone you love. A friend. A family member. A beloved pet. See them clearly in your mind.",
            12,
            "Send them these same wishes. May you be happy. May you be healthy. May you be safe. May you live with ease.",
            22,
            "Now bring to mind someone neutral. A neighbor. A coworker. Someone you see, but do not know well.",
            12,
            "Offer them the same kindness. May you be happy. May you be healthy. May you be safe. May you live with ease.",
            22,
            "Now, if you feel ready, bring to mind someone with whom you have difficulty. Gently send the same wishes. May you be happy. May you be healthy. May you be safe. May you live with ease.",
            22,
            "Finally, expand your circle of kindness to include all beings everywhere. May all beings be happy. May all beings be free from suffering.",
            22,
            "Take a deep breath. Feel the warmth in your heart. And when you are ready, gently open your eyes.",
            5,
        ],
    },
    "mantra": {
        "title": "Mantra Meditation",
        "segments": [
            "Welcome to this five minute mantra meditation. Sit comfortably, with your spine tall and your shoulders relaxed. Close your eyes.",
            6,
            "Take three deep, cleansing breaths.",
            10,
            "In mantra meditation, we use the repetition of a word or phrase to calm the mind. Today we will use the word peace.",
            8,
            "On your next inhale, silently say the word peace. On your exhale, silently say the word peace.",
            18,
            "Continue this rhythm. Peace on the inhale. Peace on the exhale.",
            26,
            "If your mind wanders, simply return to the word. Peace.",
            26,
            "Let the word ride on the breath. Let it become as natural as breathing itself.",
            32,
            "Notice how the mind begins to quiet. How thoughts soften. How the spaces between thoughts grow wider.",
            32,
            "Continue silently with the mantra. Peace. Peace. Peace.",
            36,
            "Now slowly let the mantra fade. Rest in the silence that remains.",
            22,
            "Take a deep breath. Bring movement back into your fingers and toes. And gently open your eyes.",
            5,
        ],
    },
    "transcendental": {
        "title": "Transcendental-Style Meditation",
        "segments": [
            "Welcome to this five minute transcendental-style meditation. Note that authentic Transcendental Meditation requires a personalized mantra from a certified teacher. This is a gentle introduction, using a traditional sound.",
            6,
            "Sit comfortably with your back supported, hands resting in your lap, and eyes softly closed.",
            8,
            "Take a few natural breaths. Do not try to control them.",
            12,
            "We will use the sound, ah-hum. A neutral sound that carries no meaning.",
            6,
            "Silently, in your mind, begin to repeat. Ah-hum. Ah-hum.",
            16,
            "Do not force the sound. Let it arise effortlessly, like a thought that drifts in on its own.",
            18,
            "If thoughts come, this is natural. Simply, easily, return to the sound.",
            24,
            "There is no effort here. No concentration. Just a gentle, easy repetition.",
            28,
            "If the sound changes, becomes faint, or fades into silence, allow it. This is the mind settling.",
            34,
            "Continue resting with the sound, or with the silence, whichever appears.",
            34,
            "Slowly, begin to let the practice come to a close. Sit quietly for a moment.",
            18,
            "When you are ready, gently open your eyes, taking your time to return.",
            5,
        ],
    },
    "body-scan": {
        "title": "Body Scan Meditation",
        "segments": [
            "Welcome to this five minute body scan meditation. Lie down or sit comfortably, and softly close your eyes.",
            6,
            "Take a slow, deep breath in. And a long, complete exhale.",
            10,
            "We will move our attention slowly through the body, releasing tension as we go.",
            6,
            "Begin at the top of your head. Notice any sensation here. Soften the scalp.",
            10,
            "Move down to your forehead. Release the space between the eyebrows. Let the eyes feel heavy.",
            10,
            "Relax the jaw. Let the tongue rest softly behind the teeth.",
            10,
            "Move into the neck and shoulders. Allow them to drop, away from the ears.",
            12,
            "Bring awareness to your arms. Down through the upper arms, the elbows, the forearms, the wrists. And into the hands and fingers.",
            15,
            "Notice your chest. Feel it rise and fall with each breath.",
            12,
            "Bring attention to your belly. Let it be soft. Let it expand fully with each inhale.",
            12,
            "Move into your back. Release any holding along the spine.",
            12,
            "Bring awareness to the hips. The pelvis. Let everything settle and soften.",
            12,
            "Move down through the thighs. The knees. The calves. The ankles.",
            15,
            "And finally, into the feet. Notice each toe. Let the entire body feel heavy and supported.",
            15,
            "Rest now in the awareness of the whole body, breathing as one.",
            22,
            "When you are ready, take a deeper breath. Wiggle your fingers and toes. Slowly open your eyes.",
            5,
        ],
    },
    "movement": {
        "title": "Movement Meditation",
        "segments": [
            "Welcome to this five minute movement meditation. This practice is designed to be done while walking slowly, either indoors or outdoors. If you prefer, you may also do it seated, gently swaying with the breath.",
            8,
            "Begin by standing tall, with your feet shoulder width apart. Take a deep breath in. And exhale.",
            10,
            "Bring your attention to the soles of your feet. Notice the points of contact with the ground.",
            16,
            "Begin to walk slowly. Much slower than your usual pace.",
            8,
            "As you lift one foot, notice the sensation of weight shifting. As you place the foot down, notice the contact with the earth.",
            18,
            "Coordinate with your breath. Inhale as you step. Exhale as you step.",
            24,
            "Feel the muscles working in your legs. The gentle swing of your arms. The subtle adjustments in your balance.",
            24,
            "If you walk outdoors, notice the air on your skin. The sounds around you. The colors of your surroundings.",
            24,
            "If your mind wanders, return to the sensation of your feet on the ground.",
            24,
            "Each step is an arrival. Each step is complete in itself.",
            24,
            "Slowly come to a stop. Stand quietly for a moment, feeling the stillness after motion.",
            18,
            "Take a final deep breath. Carry this present-moment awareness into your next activity.",
            5,
        ],
    },
    "guided": {
        "title": "Guided Visualization",
        "segments": [
            "Welcome to this five minute guided visualization. Find a quiet, comfortable place to sit or lie down. Gently close your eyes.",
            6,
            "Take three deep, relaxing breaths. Allow your body to soften.",
            12,
            "Imagine yourself walking along a quiet path. The air is warm. The light is soft and golden.",
            10,
            "You can hear birds singing in the distance. A gentle breeze touches your skin.",
            10,
            "The path leads you into a peaceful clearing. In the center of the clearing is a small, still pond.",
            10,
            "You walk to the edge of the pond and sit down on the soft grass. The water is perfectly clear, perfectly calm.",
            12,
            "Look at your reflection in the water. See yourself, exactly as you are, with kindness.",
            20,
            "Imagine that any worries you carry today are small leaves resting on the surface of the water. One by one, watch them gently drift away.",
            26,
            "As each leaf disappears, you feel lighter. More peaceful. More at ease.",
            20,
            "The water is now still and clear. Your mind is still and clear.",
            20,
            "Sit here, in this quiet place, for as long as you wish. Knowing you can return whenever you need.",
            26,
            "Slowly, begin to make your way back along the path. Bring the calm of the clearing with you.",
            14,
            "Take a deep breath. Feel your body. Open your eyes when you are ready.",
            5,
        ],
    },
    "vipassana": {
        "title": "Vipassana-Style Meditation",
        "segments": [
            "Welcome to this five minute vipassana, or insight, meditation. This practice helps us see things as they really are.",
            6,
            "Sit in a stable, comfortable position. Spine tall. Eyes softly closed.",
            8,
            "Begin with three deep breaths.",
            12,
            "Now allow the breath to return to its natural rhythm.",
            8,
            "Bring your attention to the rising and falling of your abdomen. As you inhale, the belly rises. As you exhale, the belly falls.",
            18,
            "Silently note: rising. Falling.",
            20,
            "When a sound arises, gently note: hearing.",
            16,
            "When a thought appears, simply note: thinking. Then return to the breath.",
            18,
            "When a sensation arises in the body, note it: tingling, warmth, pressure. Observe without reacting.",
            24,
            "Notice how every experience comes, and every experience goes. Nothing stays the same.",
            24,
            "This is the nature of all things. They arise. They pass.",
            24,
            "Rest in this clear awareness. Watching. Knowing. Not clinging.",
            30,
            "Take a deeper breath. Become aware of the body as a whole. Slowly, gently, open your eyes.",
            5,
        ],
    },
    "chakra": {
        "title": "Chakra Meditation",
        "segments": [
            "Welcome to this five minute chakra meditation. We will move attention through the seven energy centers of the body, balancing each in turn.",
            6,
            "Sit with your spine straight. Hands resting on your thighs. Eyes closed.",
            8,
            "Take three slow, deep breaths.",
            12,
            "Bring your attention to the base of your spine. The root chakra. Visualize a deep red light here. Steady. Grounding. Feel rooted to the earth.",
            18,
            "Move your awareness to just below the navel. The sacral chakra. Visualize a warm orange light. Creative. Flowing. Open.",
            18,
            "Bring attention to the upper abdomen. The solar plexus chakra. See a bright yellow light. Confidence. Strength. Personal power.",
            18,
            "Move to the center of your chest. The heart chakra. Visualize a soft green light. Love. Compassion. Connection.",
            18,
            "Bring attention to the throat. The throat chakra. See a clear blue light. Truth. Expression. Authenticity.",
            18,
            "Move to the space between your eyebrows. The third eye chakra. Visualize a deep indigo light. Intuition. Insight. Inner wisdom.",
            18,
            "Bring attention to the crown of your head. The crown chakra. See a brilliant violet, or pure white, light. Connection to all that is.",
            18,
            "Now visualize all seven lights, glowing together, in perfect balance, throughout your body.",
            20,
            "Take a deep breath. Feel the harmony in your system. Slowly open your eyes.",
            5,
        ],
    },
    "gratitude": {
        "title": "Gratitude Meditation",
        "segments": [
            "Welcome to this five minute gratitude meditation. Settle into a comfortable position, let your shoulders soften, and gently close your eyes.",
            8,
            "Take a slow breath in through your nose. And let it go through your mouth.",
            12,
            "Begin with something simple. This breath. This moment of quiet you have given yourself. Let a small thank you form in your mind.",
            16,
            "Now bring to mind a person you are grateful for. Someone who has shown you care or kindness. Picture their face.",
            14,
            "Notice what it feels like to have them in your life. Silently say to them: thank you.",
            18,
            "Now think of something small from today, or yesterday. A warm drink. A kind word. Sunlight through a window. Let it come into focus.",
            16,
            "Stay with that small good thing. Let yourself enjoy it again, as if it were happening now.",
            20,
            "Bring your attention to your body. The heart that beats without being asked. The lungs that breathe. The senses that let you take in the world. Offer your body a quiet thank you.",
            18,
            "Now think of something difficult that taught you something, or made you stronger. You do not need to be glad that it happened. Simply notice what you carried forward from it.",
            20,
            "Let all of these gather together. The people. The small moments. Your body. Your own strength. Feel the fullness of what is already here.",
            22,
            "Choose one thing to carry with you. One thing you might write down later, or say out loud to someone.",
            14,
            "Take a deeper breath in. Let a soft smile come to your face. And when you are ready, gently open your eyes.",
            5,
        ],
    },
    "box-breathing": {
        "title": "Box Breathing",
        "segments": [
            "Welcome to this five minute box breathing practice. Sit upright with your feet on the floor, rest your hands on your legs, and close your eyes or soften your gaze.",
            5,
            "Box breathing has four equal parts. Breathe in for four. Hold for four. Breathe out for four. Hold for four. Like tracing the four sides of a square.",
            5,
            "First, breathe out fully, emptying your lungs.",
            4,
            "Breathe in.", 3, "Hold.", 3, "Breathe out.", 3, "Hold.", 3,
            "Breathe in.", 3, "Hold.", 3, "Breathe out.", 3, "Hold.", 3,
            "Breathe in.", 3, "Hold.", 3, "Breathe out.", 3, "Hold.", 3,
            "Now continue on your own, at the same steady pace. In for four. Hold for four. Out for four. Hold for four.",
            38,
            "If the holds feel like a strain, shorten the count to three. Keep the breath smooth and quiet, and let your shoulders stay loose.",
            4,
            "Together again. Breathe in.", 3, "Hold.", 3, "Breathe out.", 3, "Hold.", 3,
            "Breathe in.", 3, "Hold.", 3, "Breathe out.", 3, "Hold.", 3,
            "Carry on by yourself for a few more rounds. Picture each side of the square as you go.",
            38,
            "Now let the counting go. Allow your breath to find its own easy rhythm.",
            14,
            "Notice how you feel. Perhaps a little slower. A little steadier. This breath is a tool you can use anywhere, at any time.",
            10,
            "When you are ready, open your eyes, and return to your day.",
            5,
        ],
    },
    "grounding": {
        "title": "Five Senses Grounding",
        "segments": [
            "Welcome to this five minute grounding practice. You can do this sitting or standing, with your eyes open. We will use the five senses to arrive fully in this moment.",
            6,
            "Start with one slow breath in. And a long breath out. Feel your feet on the floor.",
            10,
            "Look around you, and find five things you can see. Let your eyes rest on each one in turn. Notice its color, its shape, the way the light falls on it.",
            30,
            "Now notice four things you can feel. The fabric against your skin. The surface beneath you. The air on your face. The weight of your hands.",
            28,
            "Now listen for three things you can hear. Something close by. Something further away. And the quietest sound you can find.",
            26,
            "Notice two things you can smell. If nothing comes, simply notice the feeling of air moving through your nose.",
            20,
            "And notice one thing you can taste. Or simply the feeling of your mouth, your tongue, your jaw.",
            16,
            "Now take in all of it at once. What you see. What you feel. What you hear. You are right here.",
            24,
            "Press your feet gently into the floor. Feel the ground holding you up. Steady. Solid.",
            20,
            "Take one more slow breath in. And a long breath out.",
            12,
            "Whenever your mind races ahead, your senses can bring you back. Carry this steadiness with you as you go on with your day.",
            5,
        ],
    },
    "morning": {
        "title": "Morning Intention",
        "segments": [
            "Welcome to this five minute morning meditation. Sit comfortably, with your spine tall and your eyes gently closed.",
            8,
            "Take a deep breath in, filling your lungs. And let it out with a sigh.",
            10,
            "Once more. A full breath in. And a long breath out. Feel your body waking up.",
            14,
            "Notice how you feel this morning. Rested or tired. Calm or busy. Whatever is here, simply say hello to it.",
            18,
            "Gently stretch your attention through the body. Roll your shoulders back. Lengthen your neck. Unclench your jaw.",
            16,
            "Now think about the day ahead. Not the whole list. Just the day itself, open and unwritten.",
            18,
            "Ask yourself: how do I want to feel today? Patient. Curious. Steady. Kind. Let one word come to you.",
            22,
            "Hold that word in your mind. Breathe in, and silently say it. Breathe out, and let it settle in your chest.",
            24,
            "Now picture one moment in your day when this word will matter most. A conversation. A task. A quiet minute. See yourself meeting it in just this way.",
            24,
            "Think of one thing you are looking forward to today, however small. Let yourself feel glad about it.",
            20,
            "Come back to your breath. Feel the energy in your body. Awake. Ready.",
            14,
            "Take one last deep breath. Open your eyes. And step into your day, carrying your word with you.",
            5,
        ],
    },
    "evening": {
        "title": "Evening Wind-Down",
        "segments": [
            "Welcome to this five minute evening meditation. Lie down or sit back, somewhere you can fully rest. Let your eyes close.",
            8,
            "Breathe in slowly through your nose. And breathe out even more slowly, as if fogging a window.",
            12,
            "Again. A soft breath in. And a long, slow breath out. Let each exhale be a little longer than the inhale.",
            16,
            "The day is finished. Whatever was done is done. Whatever was left undone can wait until tomorrow.",
            18,
            "Let your mind pass lightly over the day. Morning. Afternoon. Evening. You do not need to stop anywhere. Just watch it go by.",
            22,
            "Find one good moment from today. Something that made you smile, or brought you a little ease. Rest with it for a while.",
            22,
            "If something is still weighing on you, picture setting it down beside you. It will be there in the morning if you need it. For now, your hands are empty.",
            24,
            "Now let your body grow heavy. Your legs sinking down. Your arms loose. Your face soft.",
            22,
            "Feel the surface beneath you holding all of your weight. There is nothing you need to hold up yourself.",
            24,
            "Let your breath slow down on its own. Quiet. Easy. Unhurried.",
            28,
            "You have done enough today. You can rest now. Stay here as long as you like, or let yourself drift gently toward sleep.",
            5,
        ],
    },
    "stress-release": {
        "title": "Stress Release",
        "segments": [
            "Welcome to this five minute stress release meditation. Wherever you are, pause. Let your hands rest, and close your eyes if you can.",
            6,
            "Breathe in through your nose. And sigh it out through your mouth. Let the sigh be heard.",
            10,
            "Again. Breathe in. And sigh it out. Let your shoulders fall as you do.",
            12,
            "Notice where you are holding tension right now. The jaw. The shoulders. The stomach. The hands. Simply find it.",
            16,
            "Squeeze your hands into tight fists. Hold. And let them fall open. Feel the difference.",
            14,
            "Lift your shoulders up toward your ears. Hold them there. And let them drop.",
            14,
            "Scrunch up your whole face. Hold. And let it go smooth. Let your teeth part and your tongue rest.",
            16,
            "Now breathe into your belly. Let it rise as you breathe in. Let it fall as you breathe out. Slow and low.",
            24,
            "Whatever is pressing on you, you do not have to solve it in these few minutes. For now, it can wait outside the door.",
            22,
            "With each breath out, imagine the tension draining down through your body, and out through the soles of your feet.",
            26,
            "Silently say to yourself: right now, in this moment, I am okay.",
            20,
            "Feel how much softer your body has become. Your breath slower. Your mind a little clearer.",
            16,
            "Take one more full breath in. Let it go. Open your eyes, and return at your own pace, one thing at a time.",
            5,
        ],
    },
}


# Extended ~10-minute versions. Same structure: str = spoken, int = seconds of silence.
MEDITATIONS_10 = {
    "mindfulness": [
        "Welcome to this ten minute mindfulness meditation. Find a comfortable seated position. Allow your hands to rest gently in your lap. Softly close your eyes.",
        12,
        "Take a slow, deep breath in through your nose. And gently exhale through your mouth.",
        14,
        "Take one more deep breath in. And a long, complete exhale.",
        18,
        "Allow the breath to settle into its natural rhythm. There is nothing to do. Nothing to fix. Nothing to change.",
        22,
        "Bring your attention to the present moment. To this breath. To this body. To this room.",
        25,
        "As thoughts arise, simply observe them. Like clouds passing across an open sky. There is no need to push them away. No need to follow them.",
        28,
        "If you find yourself caught in a thought, gently acknowledge it, and return to the breath.",
        25,
        "Notice the sensation of the air entering your nostrils. Cool on the inhale. Warmer on the exhale.",
        28,
        "Notice the natural pause between the in-breath and the out-breath. A small space of stillness.",
        28,
        "Now widen your awareness to the sounds around you. Without labeling them as good or bad. Simply let them rise and fall.",
        28,
        "Notice the closest sounds. Then the more distant sounds. Then the sounds beneath the sounds.",
        30,
        "Bring awareness to your body. Begin with the contact points. The feet on the floor. The seat beneath you. The hands resting in your lap.",
        25,
        "Notice any sensation. Tingling. Warmth. Tension. Heaviness. Softness. Acknowledge whatever is present.",
        30,
        "If you notice tension, breathe into that area. With each exhale, allow it to soften.",
        30,
        "Now widen your awareness to include thoughts, emotions, sensations, and sounds — all together. The full landscape of this present moment.",
        35,
        "Whatever arises is welcome. Whatever passes is welcome. You are simply here, observing.",
        35,
        "Return now to the breath. This anchor is always here for you. Steady. Constant. Calm.",
        30,
        "Take a moment to appreciate this practice. The gift of pausing. The gift of noticing.",
        18,
        "When you feel ready, begin to deepen your breath. Wiggle your fingers and toes. And gently open your eyes, carrying this mindful awareness with you.",
        5,
    ],

    "focused": [
        "Welcome to this ten minute focused meditation. Settle into a comfortable position. Spine tall. Eyes softly closed.",
        12,
        "Today we will train the mind to rest on a single anchor: the breath.",
        12,
        "Begin by taking three slow, intentional breaths. In through the nose. Out through the mouth.",
        20,
        "Allow the breath to return to its natural pace. Place your full attention on the sensation of breathing at the tip of your nose.",
        25,
        "Feel the cool air as it enters. Feel the warm air as it leaves.",
        28,
        "If your mind drifts, that is completely natural. Simply notice the wandering, and gently return your focus to the breath.",
        28,
        "Each return is the practice. Each return strengthens your focus, like a muscle.",
        25,
        "Now we will add counting. Silently count one on the exhale. Two on the next exhale. Continue up to ten. Then begin again at one.",
        30,
        "Continue counting at your own pace. If you lose count, simply start over, without frustration.",
        40,
        "Notice the moment you become aware that the mind has wandered. That moment of noticing is mindfulness itself.",
        30,
        "Return to the count. Return to the breath. Patient. Steady.",
        40,
        "Now let go of the counting. Let the breath be your only focus. Each inhale. Each exhale.",
        45,
        "Feel how the mind begins to settle. The thinking softens. The space between thoughts grows wider.",
        40,
        "Rest in this clear, focused awareness. Steady on the breath. Open. Calm.",
        45,
        "When you are ready, take one final, deeper breath. Open your eyes, and carry this clear, focused mind into your day.",
        5,
    ],

    "loving-kindness": [
        "Welcome to this ten minute loving-kindness meditation. Find a comfortable position. Place a hand over your heart, if you wish. Close your eyes.",
        12,
        "Take a few deep breaths, allowing your body to soften, and your heart to open.",
        18,
        "We begin by directing kindness toward ourselves.",
        10,
        "Silently repeat: May I be happy.",
        10,
        "May I be healthy.",
        10,
        "May I be safe.",
        10,
        "May I live with ease.",
        18,
        "Allow these wishes to settle into your body, like warm sunlight on your skin.",
        25,
        "If self-kindness is difficult, that is okay. Simply hold the intention. The practice is in the offering.",
        22,
        "Now bring to mind someone you love. A friend. A family member. A beloved pet. See them clearly.",
        15,
        "Silently send them these wishes. May you be happy. May you be healthy. May you be safe. May you live with ease.",
        25,
        "Feel the warmth of these wishes. Notice how it feels in your own heart, to wish another well.",
        25,
        "Now bring to mind someone neutral. A neighbor. A coworker. Someone you see, but do not know well.",
        15,
        "Offer them the same kindness. May you be happy. May you be healthy. May you be safe. May you live with ease.",
        25,
        "Notice how kindness can extend, even to those we barely know.",
        20,
        "Now, if you feel ready, bring to mind someone with whom you have difficulty. Just a small difficulty, to begin.",
        15,
        "Gently send the same wishes. May you be happy. May you be healthy. May you be safe. May you live with ease.",
        28,
        "There is no need to forgive. No need to forget. Simply wish them well in this moment.",
        25,
        "Finally, expand your circle of kindness to include all beings everywhere. May all beings be happy. May all beings be free from suffering.",
        25,
        "May all beings live in peace.",
        25,
        "Take a deep breath. Feel the warmth in your heart. Carry this loving-kindness with you. And when you are ready, gently open your eyes.",
        5,
    ],

    "mantra": [
        "Welcome to this ten minute mantra meditation. Sit comfortably, with your spine tall and your shoulders relaxed. Close your eyes.",
        12,
        "Take three deep, cleansing breaths.",
        18,
        "In mantra meditation, we use the repetition of a word or phrase to calm the mind. Today we will use the word peace.",
        14,
        "On your next inhale, silently say the word peace. On your exhale, silently say the word peace.",
        25,
        "Continue this rhythm. Peace on the inhale. Peace on the exhale.",
        35,
        "Let the word ride on the breath. Let it become as natural as breathing itself.",
        40,
        "If your mind wanders, simply return to the word. Peace.",
        40,
        "Notice how the mind begins to quiet. How thoughts soften. How the spaces between thoughts grow wider.",
        40,
        "If the word feels heavy, let it become light. If it feels rushed, let it slow.",
        40,
        "Continue silently with the mantra. Peace. Peace. Peace.",
        50,
        "Allow the mantra to deepen. Each repetition a little softer. A little more spacious.",
        50,
        "Now slowly let the mantra fade. Rest in the silence that remains.",
        35,
        "This silence is not empty. It is full. Full of awareness. Full of peace.",
        30,
        "Take a deep breath. Bring movement back into your fingers and toes. And gently open your eyes.",
        5,
    ],

    "transcendental": [
        "Welcome to this ten minute transcendental-style meditation. Note that authentic Transcendental Meditation requires a personalized mantra from a certified teacher. This is a gentle introduction, using a traditional sound.",
        10,
        "Sit comfortably with your back supported, hands resting in your lap, and eyes softly closed.",
        14,
        "Take a few natural breaths. Do not try to control them.",
        18,
        "We will use the sound, ah-hum. A neutral sound that carries no meaning.",
        12,
        "Silently, in your mind, begin to repeat. Ah-hum. Ah-hum.",
        25,
        "Do not force the sound. Let it arise effortlessly, like a thought that drifts in on its own.",
        30,
        "If thoughts come, this is natural. Simply, easily, return to the sound.",
        35,
        "There is no effort here. No concentration. Just a gentle, easy repetition.",
        40,
        "If the sound changes, becomes faint, or fades into silence, allow it. This is the mind settling.",
        45,
        "If a thought pulls you away, that is also fine. Gently, easily, return to the sound.",
        45,
        "Continue resting with the sound, or with the silence, whichever appears.",
        50,
        "There is nowhere to go. Nothing to achieve. Only this gentle presence.",
        50,
        "Slowly, begin to let the practice come to a close. Sit quietly for a moment, without the sound.",
        25,
        "When you are ready, gently open your eyes, taking your time to return.",
        5,
    ],

    "body-scan": [
        "Welcome to this ten minute body scan meditation. Lie down or sit comfortably, and softly close your eyes.",
        12,
        "Take a slow, deep breath in. And a long, complete exhale.",
        15,
        "Take another deep breath. Allow the body to begin to settle.",
        18,
        "We will move our attention slowly through the body, releasing tension as we go.",
        10,
        "Begin at the crown of your head. Notice any sensation here. Soften the scalp.",
        18,
        "Move down to your forehead. Release the space between the eyebrows. Let the eyes feel heavy in their sockets.",
        18,
        "Soften the cheeks. Relax the jaw. Let the tongue rest gently behind the teeth.",
        18,
        "Move into the throat. The neck. Let the neck lengthen. Let the shoulders drop, away from the ears.",
        20,
        "Bring awareness to your arms. Down through the upper arms. The elbows. The forearms. The wrists.",
        20,
        "Into the hands. Each finger. The palms. Let the hands feel heavy.",
        20,
        "Notice your chest. Feel it rise and fall with each breath. Allow the chest to soften.",
        20,
        "Bring attention to your upper back. The space between the shoulder blades. Let it widen.",
        20,
        "Move to your belly. Let it be soft. Let it expand fully with each inhale.",
        20,
        "Move into the lower back. Release any holding here. Let the spine relax into its natural curve.",
        20,
        "Bring awareness to the hips. The pelvis. Let everything settle and soften.",
        20,
        "Move down through the thighs. Heavy. Warm. Resting.",
        18,
        "The knees. Letting go of any holding.",
        15,
        "The calves. Soft. Quiet.",
        15,
        "The ankles. The feet. Each toe.",
        20,
        "Now sense the body as a whole. Feel its weight. Its warmth. Its aliveness.",
        25,
        "Rest in the awareness of the whole body, breathing as one.",
        25,
        "When you are ready, take a deeper breath. Wiggle your fingers and toes. Slowly open your eyes.",
        5,
    ],

    "movement": [
        "Welcome to this ten minute movement meditation. This practice is designed to be done while walking slowly. Indoors or outdoors. If you prefer, you may also do it seated, gently swaying with the breath.",
        12,
        "Begin by standing tall, with your feet shoulder width apart. Take a deep breath in. And exhale.",
        14,
        "Bring your attention to the soles of your feet. Notice the points of contact with the ground.",
        18,
        "Feel the weight of your body. Distributed evenly. Stable. Grounded.",
        20,
        "Begin to walk slowly. Much slower than your usual pace.",
        12,
        "As you lift one foot, notice the sensation of weight shifting. As you place the foot down, notice the contact with the earth.",
        25,
        "Feel each phase of the step. Lifting. Moving. Placing.",
        25,
        "Coordinate with your breath. Inhale as you step. Exhale as you step.",
        30,
        "Feel the muscles working in your legs. The gentle swing of your arms. The subtle adjustments in your balance.",
        30,
        "Notice the movement of your hips. Your spine. Your shoulders.",
        25,
        "If you walk outdoors, notice the air on your skin. The sounds around you. The colors of your surroundings.",
        30,
        "Notice any thoughts as they arise. Then return to the body in motion.",
        30,
        "If your mind wanders, return to the sensation of your feet on the ground.",
        30,
        "Each step is an arrival. Each step is complete in itself.",
        30,
        "Notice the rhythm. The steady, gentle pulse of walking.",
        30,
        "Slowly come to a stop. Stand quietly for a moment, feeling the stillness after motion.",
        25,
        "Take a final deep breath. Carry this present-moment awareness into your next activity.",
        5,
    ],

    "guided": [
        "Welcome to this ten minute guided visualization. Find a quiet, comfortable place to sit or lie down. Gently close your eyes.",
        12,
        "Take three deep, relaxing breaths. Allow your body to soften.",
        18,
        "Imagine yourself walking along a quiet path. The air is warm. The light is soft and golden.",
        15,
        "You can hear birds singing in the distance. A gentle breeze touches your skin.",
        18,
        "The path is soft beneath your feet. Each step relaxes you more deeply.",
        20,
        "The path leads you into a peaceful clearing. In the center of the clearing is a small, still pond.",
        18,
        "You walk to the edge of the pond and sit down on the soft grass. The water is perfectly clear, perfectly calm.",
        22,
        "Look at your reflection in the water. See yourself, exactly as you are, with kindness.",
        25,
        "Imagine that any worries you carry today are small leaves resting on the surface of the water. One by one, watch them gently drift away.",
        30,
        "As each leaf disappears, you feel lighter. More peaceful. More at ease.",
        25,
        "The water is now still and clear. Your mind is still and clear.",
        25,
        "Now imagine a warm, golden light, rising from the water. It surrounds you. It fills you.",
        25,
        "This light carries qualities of peace. Of safety. Of belonging.",
        25,
        "Breathe the light in. With each breath, it spreads through your whole body.",
        30,
        "Feel yourself completely held. Completely at home in this place.",
        30,
        "Sit here, in this quiet place, for as long as you wish. Knowing you can return whenever you need.",
        35,
        "Slowly, begin to make your way back along the path. Bring the calm of the clearing with you.",
        18,
        "The path returns you, gently, to the present moment.",
        15,
        "Take a deep breath. Feel your body. Open your eyes when you are ready.",
        5,
    ],

    "vipassana": [
        "Welcome to this ten minute vipassana, or insight, meditation. This practice helps us see things as they really are.",
        10,
        "Sit in a stable, comfortable position. Spine tall. Eyes softly closed.",
        14,
        "Begin with three deep breaths.",
        18,
        "Now allow the breath to return to its natural rhythm.",
        14,
        "Bring your attention to the rising and falling of your abdomen. As you inhale, the belly rises. As you exhale, the belly falls.",
        25,
        "Silently note: rising. Falling.",
        25,
        "Continue this gentle noting. Rising. Falling. Rising. Falling.",
        30,
        "When a sound arises, gently note: hearing. Then return to the breath.",
        25,
        "When a thought appears, simply note: thinking. Then return.",
        25,
        "When an emotion is present, note it: joy, restlessness, calm, sadness. Whatever it is, note it kindly.",
        30,
        "When a sensation arises in the body, note it: tingling, warmth, pressure, itching. Observe without reacting.",
        35,
        "Notice that whatever arises also passes. Sounds come and go. Thoughts come and go. Sensations come and go.",
        35,
        "This is the nature of all things. They arise. They pass.",
        35,
        "Nothing in our experience stays the same. Each moment is fresh. Each moment is new.",
        35,
        "Rest in this clear awareness. Watching. Knowing. Not clinging.",
        45,
        "Notice the spaciousness of awareness itself. Always here. Always still. Holding everything that arises.",
        40,
        "Take a deeper breath. Become aware of the body as a whole. Slowly, gently, open your eyes.",
        5,
    ],

    "chakra": [
        "Welcome to this ten minute chakra meditation. We will move attention through the seven energy centers of the body, balancing each in turn.",
        10,
        "Sit with your spine straight. Hands resting on your thighs. Eyes closed.",
        14,
        "Take three slow, deep breaths.",
        18,
        "Bring your attention to the base of your spine. The root chakra.",
        12,
        "Visualize a deep red light here. Steady. Grounding. Feel rooted to the earth, like the trunk of an ancient tree.",
        30,
        "Silently affirm: I am safe. I am stable. I am here.",
        25,
        "Move your awareness to just below the navel. The sacral chakra.",
        12,
        "Visualize a warm orange light. Creative. Flowing. Open.",
        30,
        "Silently affirm: I am creative. I am open. I welcome joy.",
        25,
        "Bring attention to the upper abdomen. The solar plexus chakra.",
        12,
        "See a bright yellow light, like the morning sun. Confidence. Strength. Personal power.",
        30,
        "Silently affirm: I am capable. I am strong. I trust myself.",
        25,
        "Move to the center of your chest. The heart chakra.",
        12,
        "Visualize a soft green light. Love. Compassion. Connection.",
        30,
        "Silently affirm: I am loved. I am loving. My heart is open.",
        25,
        "Bring attention to the throat. The throat chakra.",
        12,
        "See a clear blue light. Truth. Expression. Authenticity.",
        30,
        "Silently affirm: I speak my truth. My voice matters.",
        25,
        "Move to the space between your eyebrows. The third eye chakra.",
        12,
        "Visualize a deep indigo light. Intuition. Insight. Inner wisdom.",
        30,
        "Silently affirm: I trust my intuition. I see clearly.",
        25,
        "Bring attention to the crown of your head. The crown chakra.",
        12,
        "See a brilliant violet, or pure white, light. Connection to all that is.",
        30,
        "Silently affirm: I am connected. I am whole.",
        25,
        "Now visualize all seven lights, glowing together, in perfect balance, throughout your body.",
        30,
        "Feel the harmony. The alignment. The wholeness.",
        25,
        "Take a deep breath. Slowly open your eyes.",
        5,
    ],
}


def split_sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.!?])\s+", text.strip())
    return [p for p in parts if p]


async def generate_speech(text: str, voice: str, out_path: Path) -> None:
    last_err: Exception | None = None
    # The service intermittently returns "No audio was received"; retry generously.
    for attempt in range(10):
        try:
            communicate = edge_tts.Communicate(
                text, voice, rate=RATE, pitch=PITCH, volume=VOLUME, proxy=PROXY
            )
            await communicate.save(str(out_path))
            await asyncio.sleep(0.4)
            return
        except Exception as e:
            last_err = e
            wait = min(2 ** attempt, 20)
            print(f"    retry {attempt + 1} after {wait}s ({type(e).__name__})")
            await asyncio.sleep(wait)
    raise RuntimeError(f"Failed after retries: {last_err}")


def to_wav(mp3_path: Path, out_path: Path) -> None:
    # Trim the dead air edge-tts pads around each clip so our own pauses set the
    # pacing, and fade the edges so sentence joins don't click.
    trim = "silenceremove=start_periods=1:start_threshold=-50dB"
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error", "-i", str(mp3_path),
            "-af", f"{trim},areverse,{trim},areverse,afade=t=in:d=0.03,areverse,afade=t=in:d=0.08,areverse",
            "-ar", str(SAMPLE_RATE), "-ac", "1", "-c:a", "pcm_s16le",
            str(out_path),
        ],
        check=True,
    )


def make_silence(seconds: float, out_path: Path) -> None:
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", f"anullsrc=r={SAMPLE_RATE}:cl=mono",
            "-t", str(seconds),
            "-c:a", "pcm_s16le",
            str(out_path),
        ],
        check=True,
    )


def master(parts: list[Path], out_path: Path) -> None:
    list_file = out_path.with_suffix(".txt")
    with open(list_file, "w", encoding="utf-8") as f:
        for p in parts:
            f.write(f"file '{p.as_posix()}'\n")
    # VBR instead of the old 32k CBR: speech gets the bits it needs to sound clear,
    # and the long silences cost almost nothing, so files stay about the same size.
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "concat", "-safe", "0", "-i", str(list_file),
            "-af", MASTER_FILTER,
            "-ar", str(SAMPLE_RATE), "-ac", "1",
            "-c:a", "libmp3lame", "-q:a", "6",
            str(out_path),
        ],
        check=True,
    )
    list_file.unlink(missing_ok=True)


async def build_one(med_id: str, segments: list, length: int, accent: str, gender: str, voice: str, sem: asyncio.Semaphore) -> None:
    out_file = OUT_DIR / f"{med_id}-{accent}-{gender}-{length}.mp3"
    if out_file.exists() and os.environ.get("SKIP_EXISTING") == "1":
        print(f"Skipping {out_file.name} (exists)")
        return
    print(f"Starting {out_file.name}...")

    # Expand spoken segments into sentences separated by a short breath.
    pieces: list = []
    for seg in segments:
        if isinstance(seg, str):
            for j, sentence in enumerate(split_sentences(seg)):
                if j:
                    pieces.append(SENTENCE_PAUSE)
                pieces.append(sentence)
        else:
            pieces.append(float(seg))

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        parts: list[Path] = [tmp_path / f"{i:04d}.wav" for i in range(len(pieces))]

        async def make_part(i: int, piece):
            part = parts[i]
            if isinstance(piece, str):
                raw = part.with_suffix(".mp3")
                async with sem:
                    await generate_speech(piece, voice, raw)
                to_wav(raw, part)
            else:
                make_silence(piece, part)

        await asyncio.gather(*(make_part(i, p) for i, p in enumerate(pieces)))
        master(parts, out_file)
    print(f"  Wrote {out_file.name}")


async def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    only = os.environ.get("ONLY_LENGTH")
    only_accent = os.environ.get("ONLY_ACCENT")
    sem = asyncio.Semaphore(int(os.environ.get("CONCURRENCY", "4")))

    tasks = []
    # ONLY_IDS=gratitude,morning regenerates just those meditations.
    only_ids = {i for i in os.environ.get("ONLY_IDS", "").split(",") if i}

    for med_id, med in MEDITATIONS.items():
        if only_ids and med_id not in only_ids:
            continue
        for accent, voices in VOICES.items():
            if only_accent and accent != only_accent:
                continue
            for gender, voice in voices.items():
                if only != "10":
                    tasks.append(build_one(med_id, med["segments"], 5, accent, gender, voice, sem))
                if only != "5" and med_id in MEDITATIONS_10:
                    tasks.append(build_one(med_id, MEDITATIONS_10[med_id], 10, accent, gender, voice, sem))

    await asyncio.gather(*tasks)
    print("Done.")


if __name__ == "__main__":
    asyncio.run(main())
