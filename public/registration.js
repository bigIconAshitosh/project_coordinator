const get = id => document.getElementById(id);
const state = document.body.dataset.state;
const form = get('registration');
const status = get('status');
form.hidden = state !== 'new';
get('check').hidden = state !== 'pending';
get('claim').hidden = state !== 'approved';
status.textContent = {new:'Choose your username to request approval.',pending:'Awaiting administrator approval.',approved:'Approved. Claim your token below.'}[state];
get('check').onclick = () => location.reload();
get('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(get('credential').value); status.textContent = 'Token copied.'; }
  catch { get('credential').select(); status.textContent = 'Copy the selected token manually.'; }
};
async function submit(button,body) {
  button.disabled = true;
  try {
    const response = await fetch(location.pathname,{method:'POST',redirect:'error',cache:'no-store',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const {data,error} = await response.json();
    if (!response.ok) throw new Error(error.message);
    if (response.status===202) {
      form.hidden = true;
      status.textContent = 'Awaiting administrator approval. Request ' + data.requestId;
      get('check').hidden = false;
    } else {
      get('claim').hidden = true;
      status.textContent = 'Account created for ' + data.displayName + ' (' + data.id + ')';
      get('credential').value = data.token;
      get('result').hidden = false;
      history.replaceState(null,'','/');
    }
  } catch (error) { status.textContent = error.message; }
  finally { button.disabled = false; }
}
form.onsubmit = e => {
  e.preventDefault();
  submit(form.querySelector('button'),Object.fromEntries(new FormData(form)));
};
get('claim').onclick = () => submit(get('claim'),{action:'claim'});
window.addEventListener('pagehide',()=>{get('credential').value='';});
