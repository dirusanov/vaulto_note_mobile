import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { LoginResult } from '../api/auth';
import { useAuth } from '../hooks/useAuth';
import { finishSignIn } from './finishSignIn';

export const useCompleteSignIn = () => {
    const navigation = useNavigation<NativeStackNavigationProp<any>>();
    const { signIn } = useAuth();

    return async (result: LoginResult, provider: 'apple' | 'google' | 'email') => {
        if (result.needs_legal_acceptance) {
            if (!result.legal_token) throw new Error('Missing legal acceptance token');
            navigation.navigate('LegalAcceptance', { legalToken: result.legal_token, provider });
            return;
        }

        if (!result.access_token || !result.refresh_token) throw new Error('Invalid login response');
        await signIn(result.access_token, result.refresh_token);
        finishSignIn(navigation, () => navigation.navigate('NotesList'));
    };
};
