// SPDX-License-Identifier: Apache-2.0
// Opens the page that could not be opened, as soon as that is possible. The button works
// without this file too.
const open=()=>location.reload();
document.getElementById("again").addEventListener("click",event=>{event.preventDefault();open();});
addEventListener("online",()=>setTimeout(open,500),{once:true});
// A device often says that it is connected a moment before it is. So Drive keeps trying,
// less and less often, and once a minute in the end.
if(navigator.onLine){
  const wait=Math.min(Number(history.state?.wait)||2000,60000);
  setTimeout(()=>{history.replaceState({...history.state,wait:wait*2},"");open();},wait);
}
