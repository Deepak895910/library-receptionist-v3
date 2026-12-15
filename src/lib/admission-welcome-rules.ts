// Keep the parser strict: no arbitrary URL or redirect in a student message.
export function validGroupLink(value: unknown): value is string {
  return typeof value === 'string' && /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]{16,64}$/.test(value);
}
export function groupForGender(gender: unknown, girls: unknown, boys: unknown): string | null {
  const link = gender === 'female' ? girls : gender === 'male' ? boys : null;
  return validGroupLink(link) ? link : null;
}
export function welcomeText(student: string, library: string, link: string) {
  return `नमस्कार ${student},\n\n${library} में आपका हार्दिक स्वागत है। आपका एडमिशन सफलतापूर्वक हो गया है।\n\nलाइब्रेरी की महत्वपूर्ण सूचनाओं एवं अपडेट के लिए नीचे दिए गए लिंक से WhatsApp Group जॉइन करें।\n${link}\n\nग्रुप जॉइन करना वैकल्पिक है।\nधन्यवाद।\n${library}`;
}
