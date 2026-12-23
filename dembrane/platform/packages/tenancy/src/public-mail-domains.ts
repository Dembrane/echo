// Mail services anyone can get an address at. An organisation may not require its own
// sign-in for them, even where the DNS check would pass for the provider itself.
const NAMES = `
163.com 126.com aol.com ziggo.nl kpnmail.nl kpnplanet.nl planet.nl hetnet.nl home.nl
xs4all.nl casema.nl chello.nl upcmail.nl online.nl quicknet.nl telfort.nl solcon.nl
zeelandnet.nl telenet.be skynet.be proximus.be fastmail.com free.fr gmail.com googlemail.com
gmx.at gmx.ch gmx.com gmx.de gmx.net hey.com icloud.com me.com mac.com laposte.net
libero.it mail.com mail.ru msn.com orange.fr pm.me proton.me protonmail.com protonmail.ch
qq.com seznam.cz t-online.de tutanota.com tuta.com tuta.io wanadoo.fr web.de yandex.com
yandex.ru ymail.com rocketmail.com zoho.com ukr.net wp.pl o2.pl interia.pl centrum.cz
`;
const LISTED = new Set(NAMES.split(/\s+/).filter(Boolean));
// Providers that hand out addresses under many country endings.
const FAMILIES = /^(outlook|hotmail|live|yahoo)\.(com?\.)?[a-z]{2,3}$/;

export function isPublicMailDomain(domain: string): boolean {
  return LISTED.has(domain) || FAMILIES.test(domain);
}
