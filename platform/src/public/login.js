document.getElementById('login').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget, button = form.querySelector('button');
  button.disabled = true;
  try {
    const reply = await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(Object.fromEntries(new FormData(form)))});
    const data = await reply.json();
    if (!reply.ok) throw Error(data.error);
    location.replace('/admin');
  } catch (error) { document.getElementById('error').textContent = error.message; }
  finally { button.disabled = false; }
});
