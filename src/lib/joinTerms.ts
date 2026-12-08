export type JoinTermsSection = { title: string; items: string[] };
export type HostelJoinPolicy = { title: string; description: string };
export const JOIN_TERMS_ACCEPTANCE_TEXT = "I agree to the hostel's rules, payment terms, deposit policy, and damage charges.";

export const COMMON_JOIN_TERMS: JoinTermsSection[] = [
  { title: '1. Application and Admission', items: [
    'Submitting an accommodation request does not guarantee admission or confirm bed availability.',
    'Admission is subject to approval by the hostel management and successful completion of any required identity and document verification.',
    'The resident agrees to provide accurate and genuine personal, contact and identification information.',
    'Any material misrepresentation or submission of false documents may result in rejection of the application or termination of accommodation, subject to applicable law and a fair process.',
    'Accommodation will be provided only for the room/bed assigned by the hostel management.',
  ] },
  { title: '2. Rent and Payment Obligations', items: [
    'The resident agrees to pay the applicable accommodation rent and other disclosed charges as communicated by the hostel management.',
    'Rent must be paid within the specified payment period or due date.',
    'Any applicable late payment charges must be disclosed in advance and must be reasonable.',
    'The resident remains responsible for clearing all outstanding rent, utility charges and other agreed dues before vacating the premises.',
    'Any changes to rent or additional charges must be communicated in advance and handled in accordance with the agreed accommodation terms and applicable law.',
  ] },
  { title: '3. Security Deposit and Refund', items: [
    'Any security deposit collected will be held against outstanding dues, loss or damage attributable to the resident, and other deductions expressly agreed upon.',
    'The deposit may be adjusted against unpaid rent, unpaid utility bills, missing property or verified damage beyond normal wear and tear.',
    'Any deductions must be reasonably supported by relevant records, such as an inspection report, photographs, invoices or repair estimates, as appropriate.',
    'Normal wear and tear arising from ordinary use will not be treated as resident-caused damage.',
    'The remaining refundable deposit, after legitimate deductions, will be returned within the agreed refund period.',
    'Any proposed deductions should be communicated to the resident with an explanation and supporting details.',
  ] },
  { title: '4. Damage to Property and Recovery', items: [
    'The resident agrees to use hostel property, furniture, fixtures, appliances, electrical equipment and other facilities responsibly.',
    'The resident shall be responsible for damage, breakage, loss or misuse of hostel property caused by their intentional acts, negligence or failure to follow reasonable safety instructions.',
    'The hostel management may recover reasonable repair or replacement costs for damage attributable to the resident.',
    'Recovery amounts should be based on actual repair or reasonable replacement costs, taking into consideration the age, condition and depreciation of the damaged property where relevant.',
    'Damage to shared facilities may be attributed to a particular resident only where responsibility can reasonably be established. Shared recovery should not be imposed arbitrarily.',
    'The resident must promptly report any accidental damage, maintenance issue or safety hazard to the hostel management.',
    'No recovery shall be made for ordinary deterioration or damage arising from normal usage.',
  ] },
  { title: '5. Hostel Rules and Regulations', items: [
    "The resident agrees to follow the hostel's rules and regulations, including the specific house rules communicated by the management.",
    "The resident shall respect the hostel's designated entry and exit timings, visitor policies, common-area usage rules and other reasonable operational requirements.",
    'The resident shall not disturb other residents through excessive noise, inappropriate behaviour or activities that interfere with their comfort, privacy or safety.',
    'The resident shall respect the privacy, personal space and property of fellow residents.',
    'The resident shall not transfer, exchange, sublet or allow another person to occupy their assigned bed without prior written permission.',
    'The hostel management may introduce reasonable changes to house rules for safety, security and smooth operations, provided residents are appropriately informed.',
  ] },
  { title: '6. Behaviour and Discipline', items: [
    'The resident shall maintain respectful and appropriate behaviour towards fellow residents, hostel staff, management and visitors.',
    'Harassment, bullying, intimidation, physical violence, threats, discrimination, theft, vandalism or other unlawful conduct is prohibited.',
    'The resident shall not engage in activities that compromise the safety, reputation or peaceful environment of the hostel.',
    'Serious or repeated violations may result in disciplinary action, including termination of accommodation, subject to the applicable agreement and law.',
  ] },
  { title: '7. Visitors and Guests', items: [
    'Visitors are permitted only in accordance with the hostel\'s visitor policy.',
    'Visitors must comply with entry procedures, verification requirements and designated visiting hours.',
    'Overnight stays or accommodation of visitors require prior approval from the hostel management.',
    'The resident shall be responsible for the conduct of visitors invited by them and for any damage attributable to their actions.',
    'Unauthorised accommodation or allowing outsiders to access restricted residential areas is prohibited.',
  ] },
  { title: '8. Cleanliness and Maintenance', items: [
    'The resident shall maintain reasonable cleanliness and hygiene in their assigned room, bed and surrounding areas.',
    'Common facilities such as bathrooms, kitchens, dining areas and recreational spaces must be used responsibly.',
    'Waste must be disposed of in designated areas.',
    'The resident shall not intentionally damage, misuse or obstruct common facilities.',
    'The resident shall cooperate with reasonable cleaning, maintenance and inspection activities.',
  ] },
  { title: '9. Prohibited Activities', items: [
    "The following activities are prohibited within the hostel premises, subject to applicable law and the hostel's disclosed policies:",
    'Possession, consumption, distribution or use of illegal drugs or prohibited substances.',
    'Possession of illegal weapons or dangerous materials.',
    'Gambling or other unlawful activities.',
    "Smoking, alcohol consumption or other restricted activities where prohibited by the hostel's disclosed rules or applicable law.",
    'Storage of hazardous, flammable or explosive materials without lawful authorisation.',
    'Any activity that creates a risk to the safety, health or well-being of residents and staff.',
  ] },
  { title: '10. Safety and Security', items: [
    'The resident agrees to follow all reasonable safety, security and emergency instructions issued by the hostel management.',
    'Emergency exits, fire safety equipment, electrical installations and security arrangements must not be obstructed, damaged or misused.',
    'The resident shall immediately report suspicious activities, safety hazards, emergencies or security concerns to the management.',
    'The hostel management may maintain visitor records and undertake lawful identity verification procedures.',
    'Residents must cooperate with lawful police verification or other mandatory regulatory requirements, where applicable.',
  ] },
  { title: '11. Personal Belongings and Responsibility', items: [
    'The resident is responsible for safeguarding their personal belongings, cash, valuables, electronic devices and documents.',
    'The resident should secure their personal storage spaces and avoid leaving valuables unattended.',
    'The hostel management shall not be automatically responsible for loss, theft or damage to personal belongings, except where liability arises under applicable law, including due to its own negligence or wrongful conduct.',
    "The resident shall not interfere with another resident's belongings or personal storage space.",
  ] },
  { title: '12. Notice Period and Vacating', items: [
    'The resident agrees to provide the applicable notice period before voluntarily vacating the hostel.',
    'The required notice period and any applicable early departure conditions shall be communicated before admission.',
    'Rent and other agreed dues remain payable during the applicable notice period, subject to the agreed terms and applicable law.',
    'Before vacating, the resident shall return keys, access cards and other hostel property issued to them.',
    'The assigned room, bed and associated facilities must be handed over in a reasonably clean and acceptable condition, excluding normal wear and tear.',
    'Any outstanding dues or legitimate damage recovery amounts may be adjusted against the refundable security deposit.',
  ] },
  { title: '13. Termination of Accommodation', items: [
    'The hostel management may initiate termination of accommodation for serious or repeated violations of the agreed terms, non-payment of dues, unlawful activities or conduct that creates a genuine safety risk.',
    'Except where immediate action is reasonably necessary to address an emergency or serious safety threat, the resident should be informed of the violation and given a reasonable opportunity to respond or rectify it, where appropriate.',
    'Termination must follow the agreed notice and applicable legal requirements.',
    'Any outstanding financial obligations and refundable deposit amounts shall be settled transparently.',
    'No provision shall authorise unlawful eviction, arbitrary confiscation of belongings or denial of rights available under applicable law.',
  ] },
  { title: '14. Identity Verification and Personal Information', items: [
    'The resident consents to the hostel management collecting and using personal information and identification documents reasonably necessary for accommodation, resident verification, safety, emergency communication and legal compliance.',
    'Such information should be handled securely and accessed only by authorised persons for legitimate purposes.',
    'Personal information shall not be disclosed to unauthorised third parties, except where required by law or otherwise lawfully permitted.',
    'The resident agrees to provide accurate emergency contact details and notify management of relevant changes.',
    'Personal information shall be handled in accordance with applicable data protection and privacy laws.',
  ] },
  { title: '15. Complaints, Disputes and Applicable Law', items: [
    'Any complaint, concern or dispute relating to accommodation, payments, facilities or hostel management should first be raised with the hostel management for resolution.',
    'Both parties should make reasonable efforts to resolve disputes amicably.',
    'Unresolved disputes shall be dealt with under the applicable laws and the jurisdiction of competent courts or authorities.',
    'Nothing in these terms shall limit any statutory rights or remedies available to the resident under applicable Indian law.',
  ] },
  { title: '16. Acknowledgement and Acceptance', items: [
    'The resident confirms that they have read and understood these terms and conditions and the applicable hostel-specific rules.',
    'The resident acknowledges that the accommodation charges, security deposit, payment schedule, notice period and other applicable policies have been communicated to them.',
    'The resident understands that these terms, together with the applicable hostel-specific policies and agreed accommodation details, govern their stay upon acceptance of their application and commencement of accommodation.',
    'The resident agrees to comply with the above terms throughout their stay at the hostel.',
  ] },
  { title: 'Declaration', items: ['By selecting the acceptance checkbox and submitting this request, the resident provides their electronic acknowledgement and agreement to the above terms and conditions, subject to applicable law.'] },
];

export function configuredJoinPolicySections(policies: HostelJoinPolicy[] = []): JoinTermsSection[] {
  return (Array.isArray(policies) ? policies : [])
    .filter(policy => policy.title?.trim() && policy.description?.trim())
    .map(policy => ({ title: policy.title.trim(), items: [policy.description.trim()] }));
}
