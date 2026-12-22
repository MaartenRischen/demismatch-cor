/* the stakes board on demismatch.com/mismatch/: tap a situation and see what is at stake and how strong the feeling is.
   The first situation is already filled in on the page itself, so without this script it still reads. */
(function(){var b=document.getElementById("stakes-board");if(!b)return;
var LAB=["Barely felt","Faint","Strong","Overwhelming"],S=b.querySelectorAll(".sit"),T=b.querySelectorAll(".tag"),m=b.querySelector(".meter");
S.forEach(function(x){x.addEventListener("click",function(){
S.forEach(function(y){y.setAttribute("aria-pressed",y===x?"true":"false")});
var lit=x.dataset.lit.split(","),on=x.dataset.standin?"tag fake":"tag on";
T.forEach(function(t){t.className=lit.indexOf(t.textContent)>-1?on:"tag"});
m.dataset.n=x.dataset.n;m.querySelector("span").textContent=LAB[+x.dataset.n];b.querySelector(".sitnote").textContent=x.dataset.note})})})();
