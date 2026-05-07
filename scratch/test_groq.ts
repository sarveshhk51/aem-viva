import { config } from 'dotenv';
config();

async function testGroq() {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    console.error('❌ GROQ_API_KEY is not set in .env');
    return;
  }

  console.log('Testing Groq API with key:', apiKey.slice(0, 8) + '...');
  
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 10
      })
    });

    if (res.ok) {
      const json = await res.json();
      console.log('✅ Groq API is working!');
      console.log('Response:', json.choices?.[0]?.message?.content);
    } else {
      const err = await res.text();
      console.error(`❌ Groq API failed with status ${res.status}`);
      console.error('Error:', err);
    }
  } catch (e) {
    console.error('❌ Network error:', e);
  }
}

testGroq();
